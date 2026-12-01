// 계정 · 세션.
// 1단계: 브라우저 localStorage에 저장 (그 브라우저에서만 유효).
// 2단계: 같은 AuthService 인터페이스를 Supabase 등 서버 구현으로 교체.

export interface User {
  username: string;
  nickname: string;
  createdAt: number;
  guest?: boolean;
}

export interface AuthService {
  current(): User | null;
  signUp(username: string, nickname: string, password: string): Promise<User>;
  logIn(username: string, password: string): Promise<User>;
  playAsGuest(): User;
  logOut(): void;
}

export class AuthError extends Error {}

interface StoredUser extends User {
  salt: string;
  hash: string;
}

const USERS_KEY = 'cmstar.users';
const SESSION_KEY = 'cmstar.session';

function safeGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function safeSet(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* 저장소 차단(시크릿 모드 등): 세션만 유지 안 됨 */ }
}

function loadUsers(): Record<string, StoredUser> {
  try { return JSON.parse(safeGet(USERS_KEY) ?? '{}'); } catch { return {}; }
}

const toHex = (buf: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex: string) =>
  new Uint8Array(hex.match(/.{2}/g)!.map((h) => parseInt(h, 16)));

async function hashPassword(password: string, saltHex: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(saltHex), iterations: 100_000 },
    key, 256,
  );
  return toHex(bits);
}

export function validateSignUp(username: string, nickname: string, password: string): string | null {
  if (!/^[a-zA-Z0-9_]{3,16}$/.test(username)) return '아이디는 영문/숫자/_ 3~16자로 입력해 주세요.';
  if (nickname.trim().length < 2 || nickname.trim().length > 12) return '닉네임은 2~12자로 입력해 주세요.';
  if (password.length < 6) return '비밀번호는 6자 이상이어야 해요.';
  return null;
}

class LocalAuthService implements AuthService {
  private session: User | null;

  constructor() {
    try { this.session = JSON.parse(safeGet(SESSION_KEY) ?? 'null'); } catch { this.session = null; }
  }

  current() { return this.session; }

  private setSession(user: User | null) {
    this.session = user;
    safeSet(SESSION_KEY, user ? JSON.stringify(user) : null);
  }

  async signUp(username: string, nickname: string, password: string): Promise<User> {
    const err = validateSignUp(username, nickname, password);
    if (err) throw new AuthError(err);
    const users = loadUsers();
    const key = username.toLowerCase();
    if (users[key]) throw new AuthError('이미 사용 중인 아이디예요.');
    const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
    const stored: StoredUser = {
      username, nickname: nickname.trim(), createdAt: Date.now(),
      salt, hash: await hashPassword(password, salt),
    };
    users[key] = stored;
    safeSet(USERS_KEY, JSON.stringify(users));
    const user = { username, nickname: stored.nickname, createdAt: stored.createdAt };
    this.setSession(user);
    return user;
  }

  async logIn(username: string, password: string): Promise<User> {
    const stored = loadUsers()[username.toLowerCase()];
    if (!stored || (await hashPassword(password, stored.salt)) !== stored.hash) {
      throw new AuthError('아이디 또는 비밀번호가 맞지 않아요.');
    }
    const user = { username: stored.username, nickname: stored.nickname, createdAt: stored.createdAt };
    this.setSession(user);
    return user;
  }

  playAsGuest(): User {
    const user: User = {
      username: 'guest', nickname: `게스트${Math.floor(1000 + Math.random() * 9000)}`,
      createdAt: Date.now(), guest: true,
    };
    this.setSession(user);
    return user;
  }

  logOut() { this.setSession(null); }
}

export const auth: AuthService = new LocalAuthService();
