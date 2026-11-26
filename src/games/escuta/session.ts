export type TileState = 'correct' | 'present' | 'absent';

export const MAX_ATTEMPTS = 6;

/**
 * Compara o palpite com a resposta. Letras repetidas só contam
 * quantas vezes aparecem na resposta.
 */
export function scoreGuess(guess: string, answer: string): TileState[] {
  const result: TileState[] = Array(guess.length).fill('absent');
  const remaining: Record<string, number> = {};
  for (let i = 0; i < guess.length; i++) {
    if (guess[i] === answer[i]) result[i] = 'correct';
    else remaining[answer[i]] = (remaining[answer[i]] ?? 0) + 1;
  }
  for (let i = 0; i < guess.length; i++) {
    if (result[i] !== 'correct' && remaining[guess[i]] > 0) {
      result[i] = 'present';
      remaining[guess[i]]--;
    }
  }
  return result;
}

const RANK: Record<TileState, number> = { absent: 0, present: 1, correct: 2 };

export type TypeResult = 'letter' | 'full' | 'none';
export type EnterResult = 'submitted' | 'incomplete' | 'none';

/**
 * Lógica pura do jogo Escuta: o palpite é digitado no teclado comum, um
 * quadrado por letra. O cursor pode ir para qualquer quadrado (clique ou
 * setas), então dá para preencher fora de ordem e deixar buracos.
 */
export class EscutaSession {
  rows: { word: string; states: TileState[] }[] = [];
  /** Letras do palpite atual, uma por quadrado ('' = vazio). */
  slots: string[];
  /** Quadrado selecionado; igual a `length` quando a linha está completa e nenhum está selecionado. */
  cursor = 0;
  status: 'playing' | 'won' | 'lost' = 'playing';
  /** Melhor estado conhecido de cada letra (para o painel de letras). */
  letterStates: Record<string, TileState> = {};

  constructor(public readonly answer: string) {
    this.slots = Array(answer.length).fill('');
  }

  get length(): number {
    return this.answer.length;
  }

  /** Palpite atual; quadrados vazios aparecem como espaço. */
  get current(): string {
    return this.slots.map((c) => c || ' ').join('');
  }

  get complete(): boolean {
    return this.slots.every(Boolean);
  }

  /** Escreve uma letra (A–Z) no quadrado selecionado e segue para o próximo vazio. */
  type(letter: string): TypeResult {
    if (this.status !== 'playing' || !/^[A-Z]$/.test(letter)) return 'none';
    if (this.cursor >= this.length) return 'full';
    this.slots[this.cursor] = letter;
    this.cursor = this.nextEmpty(this.cursor);
    return 'letter';
  }

  /** Seleciona um quadrado. */
  select(index: number) {
    if (this.status !== 'playing') return;
    this.cursor = Math.max(0, Math.min(index, this.length - 1));
  }

  /** Move a seleção para a esquerda (-1) ou direita (+1). */
  move(delta: number) {
    this.select(this.cursor + delta);
  }

  /** Enter: envia o palpite se todos os quadrados estiverem preenchidos. */
  enter(): EnterResult {
    if (this.status !== 'playing') return 'none';
    if (!this.complete) {
      this.cursor = this.slots.indexOf('');
      return 'incomplete';
    }
    this.submit();
    return 'submitted';
  }

  /** Apaga a letra selecionada; se o quadrado já estiver vazio, volta um e apaga. */
  backspace() {
    if (this.status !== 'playing') return;
    if (this.cursor < this.length && this.slots[this.cursor]) {
      this.slots[this.cursor] = '';
    } else if (this.cursor > 0) {
      this.cursor--;
      this.slots[this.cursor] = '';
    }
  }

  /** Apaga a letra selecionada sem mover o cursor. */
  delete() {
    if (this.status !== 'playing' || this.cursor >= this.length) return;
    this.slots[this.cursor] = '';
  }

  /** Próximo quadrado vazio depois de `from` (dá a volta pelo começo); `length` se não houver. */
  private nextEmpty(from: number): number {
    for (let k = 1; k <= this.length; k++) {
      const i = (from + k) % this.length;
      if (!this.slots[i]) return i;
    }
    return this.length;
  }

  private submit() {
    const word = this.slots.join('');
    const states = scoreGuess(word, this.answer);
    this.rows.push({ word, states });
    states.forEach((s, i) => {
      const prev = this.letterStates[word[i]];
      if (!prev || RANK[s] > RANK[prev]) this.letterStates[word[i]] = s;
    });
    this.slots = Array(this.length).fill('');
    this.cursor = 0;
    if (word === this.answer) this.status = 'won';
    else if (this.rows.length >= MAX_ATTEMPTS) this.status = 'lost';
  }
}
