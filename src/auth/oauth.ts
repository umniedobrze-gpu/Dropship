import http from 'node:http';
import crypto from 'node:crypto';
import readline from 'node:readline/promises';
import { spawn } from 'node:child_process';

export const randomState = () => crypto.randomBytes(16).toString('hex');

export function pkce() {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challengeS256 = crypto.createHash('sha256').update(verifier).digest('base64url');
  // TikTok desktop flow documents a hex-encoded SHA256 challenge.
  const challengeHex = crypto.createHash('sha256').update(verifier).digest('hex');
  return { verifier, challengeS256, challengeHex };
}

export function openBrowser(url: string) {
  try {
    if (process.platform === 'win32') spawn('rundll32', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref();
    else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch {
    /* URL is printed anyway */
  }
}

/**
 * Get the authorization code. If redirectUri points at localhost, a one-shot local
 * server catches the callback; otherwise the user pastes the URL they landed on.
 */
export async function getAuthCode(authUrl: string, redirectUri: string, expectedState: string): Promise<{ code: string; params: URLSearchParams }> {
  console.log('\nOtwórz w przeglądarce i zaloguj się:\n');
  console.log(authUrl + '\n');
  openBrowser(authUrl);

  const ru = new URL(redirectUri);
  const local = ['localhost', '127.0.0.1'].includes(ru.hostname);
  let params: URLSearchParams;
  if (local) {
    params = await new Promise<URLSearchParams>((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const u = new URL(req.url ?? '/', redirectUri);
        if (u.pathname !== ru.pathname) {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<h2>Gotowe — możesz zamknąć tę kartę i wrócić do terminala.</h2>');
        server.close();
        resolve(u.searchParams);
      });
      server.on('error', reject);
      server.listen(Number(ru.port || 80), ru.hostname);
      console.log(`Czekam na przekierowanie na ${redirectUri} …`);
    });
  } else {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const pasted = await rl.question('Po zalogowaniu wklej tutaj PEŁNY adres strony, na którą zostałeś przekierowany:\n> ');
    rl.close();
    params = new URL(pasted.trim()).searchParams;
  }
  if (params.get('error')) throw new Error(`Platforma odrzuciła autoryzację: ${params.get('error')} ${params.get('error_description') ?? ''}`);
  if (params.get('state') !== expectedState) throw new Error('Niezgodny parametr state — przerwano (możliwa podmiana żądania).');
  const code = params.get('code');
  if (!code) throw new Error('Brak parametru code w adresie przekierowania.');
  return { code, params };
}

export async function ask(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question(question);
  rl.close();
  return a.trim();
}

export function requireEnv(...names: string[]): Record<string, string> {
  const missing = names.filter((n) => !process.env[n]?.trim());
  if (missing.length) throw new Error(`Uzupełnij w .env: ${missing.join(', ')}`);
  return Object.fromEntries(names.map((n) => [n, process.env[n]!.trim()]));
}
