// Jak se nástroj jmenuje lidsky, společné pro mobil a počítač. Technické jméno
// (mcp__notion-7f71__create-pages) nikomu nic neřekne.

const OWN: Record<string, string> = {
  Bash: 'Spouštět příkazy',
  PowerShell: 'Spouštět příkazy ve Windows',
  Read: 'Číst soubory',
  Write: 'Vytvářet soubory',
  Edit: 'Upravovat soubory',
  MultiEdit: 'Upravovat soubory',
  NotebookEdit: 'Upravovat notebooky',
  Grep: 'Hledat v souborech',
  Glob: 'Hledat soubory',
  WebFetch: 'Číst webové stránky',
  WebSearch: 'Hledat na webu',
  Task: 'Pustit pomocníka',
  Agent: 'Pustit pomocníka',
};

const words = (raw: string) => raw.replace(/[-_]+/g, ' ').trim();
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** „notion-7f71“ je Notion, čtyři znaky na konci přidává server, aby se jména nepletla. */
export const connectorName = (server: string) => capital(words(server.replace(/-[0-9a-f]{4}$/, '')));

/** Platí i pro uložené povolení, kde hvězdička znamená celý konektor. */
export function toolTitle(tool: string): { title: string; sub: string } {
  const [, server, action] = /^mcp__(.+?)__(.+)$/.exec(tool) || [];
  if (!server) return { title: OWN[tool] || tool, sub: '' };
  return { title: connectorName(server), sub: action === '*' ? 'Celý konektor' : capital(words(action)) };
}
