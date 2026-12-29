// Helpers for Anthropic prompt caching (`cache_control: { type: 'ephemeral' }`)
// and safe text extraction across thinking + text response blocks.

/**
 * Wrap one or more system prompt strings into Anthropic text blocks with an
 * ephemeral cache breakpoint on the final (or each static) block.
 *
 * Caching the system prompt + tool definitions cuts repeated input token cost
 * by up to ~90% across multi-turn chats and server-side tool loops.
 *
 * @param {string | string[]} blocks
 * @returns {Array<{ type: 'text', text: string, cache_control?: { type: 'ephemeral' } }>}
 */
export function cachedSystemBlocks(blocks) {
  const list = (Array.isArray(blocks) ? blocks : [blocks])
    .filter((b) => typeof b === 'string' && b.trim().length > 0);
  if (list.length === 0) return [];
  return list.map((text, idx) => (
    idx === list.length - 1
      ? { type: 'text', text, cache_control: { type: 'ephemeral' } }
      : { type: 'text', text }
  ));
}

/**
 * Return a shallow copy of an Anthropic `tools` array with an ephemeral cache
 * breakpoint attached to the final tool definition.
 *
 * @param {Array<object>} tools
 * @returns {Array<object>}
 */
export function withCachedLastTool(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return tools;
  return tools.map((tool, idx) => (
    idx === tools.length - 1
      ? { ...tool, cache_control: { type: 'ephemeral' } }
      : tool
  ));
}

/**
 * Safely extract concatenated text from a Claude `response.content` array,
 * skipping thinking or tool_use blocks.
 *
 * @param {Array<{ type?: string, text?: string }> | null | undefined} content
 * @returns {string}
 */
export function extractTextFromContent(content) {
  if (!Array.isArray(content)) return '';
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('')
    .trim();
}
