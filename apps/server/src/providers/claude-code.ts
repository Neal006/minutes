import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { ANSWER_SYSTEM, EXTRACT_SYSTEM, Extraction, formatSources, type Llm } from '../ai.ts';
import { EXTRACTION_SCHEMA, type CallEvent, type OnCall } from './openrouter.ts';

interface CliResult {
  is_error: boolean;
  result?: string;
  structured_output?: unknown;
  stop_reason?: string | null;
  session_id?: string;
}

/**
 * Claude through the locally installed, signed-in Claude Code CLI: uses the claude.ai plan's
 * limits instead of an API key. For a personal machine; a server should use `anthropic`.
 */
export function claudeCodeLlm(env = process.env, onCall?: OnCall): Llm {
  const model = env.CLAUDE_MODEL || 'claude-sonnet-5';
  // An API key in .env would silently take over from the login and bill the API account.
  const { ANTHROPIC_API_KEY: _key, ANTHROPIC_AUTH_TOKEN: _token, ...childEnv } = env;

  async function run(task: CallEvent['task'], system: string, prompt: string, extra: string[]): Promise<CliResult> {
    const t0 = performance.now();
    // Transcripts are untrusted text: no tools, MCP servers, hooks or project files are available to the model.
    const args = ['-p', '--model', model, '--tools', '', '--safe-mode', '--strict-mcp-config', '--no-session-persistence',
      '--output-format', 'json', '--system-prompt', system, ...extra];
    const res = await new Promise<CliResult>((resolve, reject) => {
      const child = execFile('claude', args, { cwd: tmpdir(), env: childEnv, timeout: 300_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
        if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new Error('Claude Code CLI (claude) not found on PATH'));
        if (err?.killed) return reject(new Error('Claude Code timed out'));
        try {
          resolve(JSON.parse(stdout) as CliResult); // failures are also reported as JSON, with exit code 1
        } catch {
          // Not err.message: it contains the whole command line.
          reject(new Error(`Claude Code returned no JSON (exit ${err?.code ?? 0}). Run "claude" in a terminal to check the login`));
        }
      });
      child.stdin!.on('error', () => {}); // EPIPE when the CLI exits early; the callback reports why
      child.stdin!.end(prompt); // stdin, so the transcript isn't visible in `ps` or capped by the argument limit
    });
    if (res.is_error) throw new Error(`Claude Code: ${res.result || 'request failed'}`);
    if (res.stop_reason === 'refusal') throw new Error('Claude declined this request');
    onCall?.({ task, provider: 'claude-code', model, id: res.session_id, ms: Math.round(performance.now() - t0) });
    return res;
  }

  return {
    async extract(transcript) {
      const res = await run('notes', EXTRACT_SYSTEM, `<transcript>\n${transcript}\n</transcript>`, ['--effort', 'medium', '--json-schema', JSON.stringify(EXTRACTION_SCHEMA)]);
      return Extraction.parse(res.structured_output);
    },
    async answer(question, sources) {
      const res = await run('answer', ANSWER_SYSTEM, `<excerpts>\n${formatSources(sources)}\n</excerpts>\n\nQuestion: ${question}`, ['--effort', 'low']);
      if (!res.result?.trim()) throw new Error('Claude Code returned an empty answer');
      return res.result.trim();
    },
  };
}
