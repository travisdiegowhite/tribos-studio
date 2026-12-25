import { describe, it, expect } from 'vitest';
import {
  cachedSystemBlocks,
  withCachedLastTool,
  extractTextFromContent,
} from './promptCache.js';

describe('promptCache helpers', () => {
  it('wraps a single string system prompt with ephemeral cache_control', () => {
    expect(cachedSystemBlocks('You are a coach.')).toEqual([
      { type: 'text', text: 'You are a coach.', cache_control: { type: 'ephemeral' } },
    ]);
  });

  it('places cache_control only on the final non-empty block when given an array', () => {
    expect(cachedSystemBlocks(['Static prefix', '', 'Dynamic context'])).toEqual([
      { type: 'text', text: 'Static prefix' },
      { type: 'text', text: 'Dynamic context', cache_control: { type: 'ephemeral' } },
    ]);
  });

  it('returns an empty array for blank input', () => {
    expect(cachedSystemBlocks('')).toEqual([]);
    expect(cachedSystemBlocks(['   '])).toEqual([]);
  });

  it('attaches cache_control to the last tool without mutating the source array', () => {
    const tools = [{ name: 'a' }, { name: 'b' }];
    const cached = withCachedLastTool(tools);
    expect(cached).toEqual([
      { name: 'a' },
      { name: 'b', cache_control: { type: 'ephemeral' } },
    ]);
    expect(tools[1].cache_control).toBeUndefined();
  });

  it('extracts text while skipping thinking and tool_use blocks', () => {
    const content = [
      { type: 'thinking', thinking: 'internal' },
      { type: 'text', text: 'Ride easy ' },
      { type: 'tool_use', name: 'calendar_change', input: {} },
      { type: 'text', text: 'today.' },
    ];
    expect(extractTextFromContent(content)).toBe('Ride easy today.');
  });
});
