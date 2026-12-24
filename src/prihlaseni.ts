// Server hlásí chyby přihlášení anglicky, člověk je dostane česky. Společné pro mobil a počítač.
const CZECH: Record<string, string> = {
  'Invalid username or password': 'Jméno nebo heslo nesedí',
  'Username and password are required': 'Vyplň jméno i heslo',
  'Username must be at least 3 characters, password at least 6 characters': 'Jméno aspoň 3 znaky, heslo aspoň 6 znaků',
  'User already exists. This is a single-user system.': 'Účet už existuje, přihlas se do něj',
  'Username already exists': 'Takové jméno už existuje',
  'Internal server error': 'Něco se pokazilo na serveru, zkus to za chvíli',
};

export const loginError = (message: string): string => CZECH[message] ?? message;
