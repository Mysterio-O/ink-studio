// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AiScriptError,
  buildScriptPrompt,
  clearAiCredentials,
  extractScriptFromAiResponse,
  generateScript,
  loadAiCredentials,
  saveAiCredentials,
  type FetchLike,
} from '../aiScript';

function fakeFetch(payload: unknown, ok = true, status = 200): FetchLike {
  return async () => ({
    ok,
    status,
    statusText: ok ? 'OK' : 'Error',
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  });
}

describe('buildScriptPrompt', () => {
  it('includes topic, clip count, and format rules', () => {
    const p = buildScriptPrompt({ topic: 'Native American daily life', clipCount: 12, targetMinutes: 3 });
    expect(p).toContain('Native American daily life');
    expect(p).toContain('Exactly 12 lines');
    expect(p).toContain('[ID | ARCHETYPE | MOTION | TRANSITION | LABEL]');
    expect(p).toContain('3-minute');
  });
});

describe('extractScriptFromAiResponse', () => {
  it('parses plain preset lines', () => {
    const lines = extractScriptFromAiResponse(
      '[IMG-001 | SCENE | zoom-in | dissolve | HOOK] First beat.\n[IMG-002 | SCENE | zoom-in | dissolve | NEXT] Second beat.',
    );
    expect(lines).toHaveLength(2);
    expect(lines[0].text).toBe('First beat.');
  });

  it('unwraps fenced code blocks', () => {
    const lines = extractScriptFromAiResponse(
      'Here you go:\n```text\n[IMG-001 | SCENE | zoom-in | cut | A] Alpha line.\n[IMG-002 | SCENE | zoom-in | cut | B] Beta line.\n```\nEnjoy!',
    );
    expect(lines).toHaveLength(2);
    expect(lines[1].text).toBe('Beta line.');
  });
});

describe('generateScript', () => {
  it('posts to chat completions and parses the reply', async () => {
    const content =
      '[IMG-001 | SCENE | zoom-in | dissolve | HOOK] Opening line.\n[VID-001 | VID-ACTION | zoom-in | dissolve | PAYOFF] Closing line.';
    let calledUrl = '';
    let calledBody: unknown = null;

    const result = await generateScript(
      {
        topic: 'test topic',
        clipCount: 2,
        apiKey: 'sk-test',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
      },
      (async (url: string, init?: RequestInit) => {
        calledUrl = url;
        calledBody = init?.body;
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          text: async () => '',
          json: async () => ({ model: 'gpt-4o-mini', choices: [{ message: { content } }] }),
        };
      }) as FetchLike,
    );

    expect(calledUrl).toBe('https://api.openai.com/v1/chat/completions');
    expect(String(calledBody)).toContain('test topic');
    expect(result.lines).toHaveLength(2);
    expect(result.lines[1].isHybridVid).toBe(true);
    expect(result.model).toBe('gpt-4o-mini');
  });

  it('normalizes base URLs missing /v1', async () => {
    let calledUrl = '';
    await generateScript(
      { topic: 'x', apiKey: 'k', baseUrl: 'https://api.openai.com' },
      (async (url: string) => {
        calledUrl = url;
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          text: async () => '',
          json: async () => ({
            choices: [{ message: { content: '[IMG-001 | SCENE | zoom-in | cut | L] hi there' } }],
          }),
        };
      }) as FetchLike,
    );
    expect(calledUrl).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('throws when API key or topic missing', async () => {
    await expect(generateScript({ topic: 'x', apiKey: '' })).rejects.toBeInstanceOf(AiScriptError);
    await expect(generateScript({ topic: '', apiKey: 'k' })).rejects.toBeInstanceOf(AiScriptError);
  });

  it('throws on HTTP errors', async () => {
    await expect(
      generateScript(
        { topic: 'x', apiKey: 'k' },
        fakeFetch({ error: 'nope' }, false, 401) as FetchLike,
      ),
    ).rejects.toThrow(/401/);
  });

  it('throws when the reply has no parseable lines', async () => {
    await expect(
      generateScript(
        { topic: 'x', apiKey: 'k' },
        fakeFetch({ choices: [{ message: { content: 'sorry, no script' } }] }) as FetchLike,
      ),
    ).rejects.toThrow(/no parseable/i);
  });
});

describe('AI credential storage', () => {
  beforeEach(() => {
    clearAiCredentials();
  });

  it('saves and loads credentials from localStorage', () => {
    saveAiCredentials({ apiKey: 'sk-abc', baseUrl: 'https://x.test/v1', model: 'm1' });
    const c = loadAiCredentials();
    expect(c.apiKey).toBe('sk-abc');
    expect(c.baseUrl).toBe('https://x.test/v1');
    expect(c.model).toBe('m1');
    clearAiCredentials();
    expect(loadAiCredentials().apiKey).toBe('');
  });
});
