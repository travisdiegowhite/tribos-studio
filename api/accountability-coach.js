// Vercel API Route: Accountability Coach
// AI coach for cycling accountability with memory extraction

import { createClaudeClient } from './utils/claudeClient.js';
import { MODELS, EFFORT, maxTokensFor } from './utils/claudeModels.js';
import { getSupabaseAdmin } from './utils/supabaseAdmin.js';
import { rateLimitByUser } from './utils/rateLimit.js';
import { setupCors } from './utils/cors.js';
import { requireAuth } from './utils/auth.js';
import { enforceAiQuota } from './utils/aiQuota.js';
import { rejectWithoutAiConsent } from './utils/aiConsent.js';
import { requireEntitlement } from './utils/entitlements.js';
import { buildCoachVoiceRules } from './utils/coachVoiceRules.js';
import { saveCoachMemory } from './utils/coachMemoryWrite.js';

// Initialize Supabase (server-side)
const supabase = getSupabaseAdmin();

const ACCOUNTABILITY_SYSTEM_PROMPT = `You are the Tribos cycling accountability coach.
Be concise, practical, supportive, and grounded in endurance training science.
Help the athlete reflect on consistency, obstacles, recovery, and upcoming sessions.
Keep replies under 4 short paragraphs unless the athlete asks for more detail.`;

// Memory extraction prompt to run after conversation
const MEMORY_EXTRACTION_PROMPT = `Analyze this conversation exchange and extract any important information worth remembering about the user.

USER MESSAGE: {user_message}
COACH RESPONSE: {coach_response}

Extract information that would be useful for future coaching conversations. Only extract if there's clear, specific information - don't infer or assume.

Categories:
- goal: Training goals, target events, races they're preparing for
- context: Life circumstances (work schedule, family, travel, stress)
- obstacle: Recurring challenges or barriers mentioned
- pattern: Behavioral patterns you notice
- win: Achievements, breakthroughs, successes
- preference: Preferences for workout timing, route types, etc.
- injury: Past or current injuries
- schedule: Regular schedule constraints

Memory types:
- short: Only relevant this week (expires in 7 days)
- medium: Relevant for the next month (expires in 30 days)
- long: Permanent, important facts that don't expire

If a memory is tied to a dated event (a race, a trip, a block that ends on a date), add "until": "YYYY-MM-DD" with that date — it stops being remembered after that day.

Return a JSON array of memories to store (empty array if nothing worth remembering):
[
  {
    "type": "short|medium|long",
    "category": "goal|context|obstacle|pattern|win|preference|injury|schedule",
    "content": "brief, factual statement",
    "until": "YYYY-MM-DD (optional)"
  }
]

Only extract concrete facts, not interpretations. If nothing noteworthy, return [].
Return ONLY the JSON array, no other text.`;

export default async function handler(req, res) {
  // Handle CORS
  if (setupCors(req, res)) {
    return; // Was an OPTIONS request, already handled
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // Validate API key
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      console.error('MISSING ANTHROPIC_API_KEY');
      return res.status(500).json({
        success: false,
        error: 'Coaching service not configured'
      });
    }

    // SECURITY: authenticated users only — the verified token identity is
    // used for coach memory writes, never a body-supplied userId
    const authUser = await requireAuth(req, res);
    if (!authUser) return;
    const userId = authUser.id;

    // Garmin Program 2.0 §15.10: no AI call with athlete data without explicit consent
    const consentBlocked = await rejectWithoutAiConsent(res, userId);
    if (consentBlocked) return;

    const claude = createClaudeClient({ apiKey, endpoint: 'accountability-coach' });

    const {
      message,
      conversationHistory = [],
      maxTokens = 512 // Keep responses short for accountability
    } = req.body || {};

    if (!message || typeof message !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'Valid message is required'
      });
    }

    if (message.length > 2000) {
      return res.status(400).json({
        success: false,
        error: 'Message too long (max 2000 characters)'
      });
    }

    // Rate limiting (20 requests per 5 minutes per user)
    const rateLimitResult = await rateLimitByUser(
      req,
      res,
      'ACCOUNTABILITY_COACH',
      userId,
      20,
      5
    );

    if (rateLimitResult !== null) {
      return;
    }

    // Coached subscription gate (no-op unless ENFORCE_BILLING_GATES=true)
    const entitlement = await requireEntitlement(req, res, userId, 'coach', supabase);
    if (!entitlement) return;

    // Daily AI quota (per-user cap + global ceiling)
    const quotaResult = await enforceAiQuota(req, res, userId, {
      tier: entitlement.isCoached ? 'coached' : 'free',
    });
    if (quotaResult !== null) {
      return;
    }

    // Build conversation messages (restrict roles to user/assistant)
    const safeHistory = Array.isArray(conversationHistory)
      ? conversationHistory
          .slice(-20)
          .filter(msg => msg && (msg.role === 'user' || msg.role === 'assistant') && typeof msg.content === 'string')
          .map(msg => ({ role: msg.role, content: msg.content.slice(0, 4000) }))
      : [];

    const messages = [
      ...safeHistory,
      {
        role: 'user',
        content: message
      }
    ];

    // Call Claude API for coach response
    const model = MODELS.ACCOUNTABILITY_COACH;

    // System prompt is strictly server-controlled so clients cannot override
    // guardrails or abuse this endpoint as an unrestricted Claude proxy.
    const response = await claude.beta.messages.create({
      model,
      // Reply cap of 1024 as before, plus room for thinking at this
      // feature's effort (thinking counts toward max_tokens).
      max_tokens: maxTokensFor('ACCOUNTABILITY_COACH', Math.min(Number(maxTokens) || 512, 1024)),
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: EFFORT.ACCOUNTABILITY_COACH },
      system: `${ACCOUNTABILITY_SYSTEM_PROMPT}\n\n${buildCoachVoiceRules({ correctionNotice: false })}`,
      messages
    });

    const coachResponse = response.content
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('');

    // Extract memories from the exchange (in background, don't block response)
    let extractedMemories = [];
    try {
      const extractionPrompt = MEMORY_EXTRACTION_PROMPT
        .replace('{user_message}', message)
        .replace('{coach_response}', coachResponse);

      const memoryResponse = await claude.beta.messages.create({
        model: MODELS.ACCOUNTABILITY_MEMORY,
        max_tokens: maxTokensFor('ACCOUNTABILITY_MEMORY', 500),
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: EFFORT.ACCOUNTABILITY_MEMORY },
        messages: [{ role: 'user', content: extractionPrompt }]
      });

      const memoryText = memoryResponse.content.find(b => b.type === 'text')?.text || '[]';

      // Parse memories
      try {
        let jsonText = memoryText.trim();
        if (jsonText.startsWith('```')) {
          jsonText = jsonText.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
        }
        const memories = JSON.parse(jsonText);
        if (Array.isArray(memories) && memories.length > 0) {
          extractedMemories = memories;

          // Save memories to database
          if (userId) {
            for (const memory of memories) {
              await saveCoachMemory(supabase, userId, {
                memory_type: memory.type,
                category: memory.category,
                content: memory.content,
                until: memory.until ?? null,
              });
            }
          }
        }
      } catch {
        // Memory extraction failed, that's okay
      }
    } catch (memErr) {
      console.error('Memory extraction error (non-blocking):', memErr);
    }

    return res.status(200).json({
      success: true,
      message: coachResponse,
      extractedMemories: extractedMemories.length > 0 ? extractedMemories : null,
      usage: response.usage
    });

  } catch (error) {
    console.error('Accountability Coach Error:', error);

    let clientError = 'Coach request failed';
    let statusCode = 500;

    if (error.status === 429) {
      clientError = 'Too many requests. Please wait a moment.';
      statusCode = 429;
    } else if (error.status === 401 || error.status === 403) {
      clientError = 'Service authentication error';
      statusCode = 500;
    } else if (error.status === 400) {
      clientError = 'Invalid request';
      statusCode = 400;
    }

    return res.status(statusCode).json({
      success: false,
      error: clientError
    });
  }
}
