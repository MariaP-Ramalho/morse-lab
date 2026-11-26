import { describe, expect, it } from 'vitest';
import { EscutaSession, MAX_ATTEMPTS, scoreGuess } from './session';
import { WORDS, wordPicker } from './words.pt';

/** Digita uma palavra letra a letra. */
function typeWord(s: EscutaSession, word: string) {
  for (const c of word) s.type(c);
}

describe('scoreGuess', () => {
  it('marca certas, presentes e ausentes', () => {
    expect(scoreGuess('PORTA', 'PRAIA')).toEqual(['correct', 'absent', 'present', 'absent', 'correct']);
  });
  it('letras repetidas só contam quantas existem na resposta', () => {
    // PRAIA tem dois A, ambos acertados nas posições 3 e 5: o primeiro A do palpite sobra.
    expect(scoreGuess('ARARA', 'PRAIA')).toEqual(['absent', 'correct', 'correct', 'absent', 'correct']);
    // Um A em lugar errado e um certo.
    expect(scoreGuess('AMIGA', 'PRAIA')).toEqual(['present', 'absent', 'present', 'absent', 'correct']);
  });
});

describe('EscutaSession', () => {
  it('monta o palpite com letras digitadas e envia com enter', () => {
    const s = new EscutaSession('PRAIA');
    typeWord(s, 'PORTA');
    expect(s.current).toBe('PORTA');
    expect(s.enter()).toBe('submitted');
    expect(s.rows).toHaveLength(1);
    expect(s.letterStates.P).toBe('correct');
    expect(s.letterStates.O).toBe('absent');
  });

  it('ganha ao acertar a palavra', () => {
    const s = new EscutaSession('PRAIA');
    typeWord(s, 'PRAIA');
    expect(s.enter()).toBe('submitted');
    expect(s.status).toBe('won');
  });

  it('enter com palavra incompleta não envia', () => {
    const s = new EscutaSession('PRAIA');
    typeWord(s, 'PR');
    expect(s.enter()).toBe('incomplete');
    expect(s.rows).toHaveLength(0);
  });

  it('só aceita letras de A a Z', () => {
    const s = new EscutaSession('PRAIA');
    expect(s.type('1')).toBe('none');
    expect(s.type('a')).toBe('none');
    expect(s.type('AB')).toBe('none');
    expect(s.current).toBe('     ');
  });

  it('não passa do tamanho da palavra', () => {
    const s = new EscutaSession('PRAIA');
    typeWord(s, 'PORTA');
    expect(s.type('X')).toBe('full');
    expect(s.current).toBe('PORTA');
  });

  it('backspace apaga a última letra', () => {
    const s = new EscutaSession('PRAIA');
    typeWord(s, 'PO');
    s.backspace();
    expect(s.current).toBe('P    ');
    expect(s.cursor).toBe(1);
  });

  it('permite deixar quadrados vazios e preencher fora de ordem', () => {
    const s = new EscutaSession('PRAIA');
    s.select(2);
    typeWord(s, 'AI');
    expect(s.current).toBe('  AI ');
    expect(s.cursor).toBe(4);
    s.type('A');
    // Sem vazios à direita, o cursor volta para o primeiro vazio.
    expect(s.cursor).toBe(0);
    expect(s.enter()).toBe('incomplete');
    typeWord(s, 'PR');
    expect(s.current).toBe('PRAIA');
    expect(s.enter()).toBe('submitted');
    expect(s.status).toBe('won');
  });

  it('enter incompleto leva o cursor ao primeiro quadrado vazio', () => {
    const s = new EscutaSession('PRAIA');
    typeWord(s, 'PO');
    s.select(4);
    s.type('A');
    s.select(0);
    expect(s.enter()).toBe('incomplete');
    expect(s.cursor).toBe(2);
  });

  it('setas movem o cursor dentro da linha e a letra é sobrescrita', () => {
    const s = new EscutaSession('PRAIA');
    typeWord(s, 'PO');
    s.move(-1);
    expect(s.cursor).toBe(1);
    s.type('R');
    expect(s.current).toBe('PR   ');
    s.move(-10);
    expect(s.cursor).toBe(0);
    s.move(10);
    expect(s.cursor).toBe(4);
  });

  it('delete apaga o quadrado selecionado sem mover', () => {
    const s = new EscutaSession('PRAIA');
    typeWord(s, 'PRA');
    s.select(1);
    s.delete();
    expect(s.current).toBe('P A  ');
    expect(s.cursor).toBe(1);
  });

  it('backspace num quadrado preenchido apaga ele mesmo', () => {
    const s = new EscutaSession('PRAIA');
    typeWord(s, 'PRA');
    s.select(0);
    s.backspace();
    expect(s.current).toBe(' RA  ');
    expect(s.cursor).toBe(0);
  });

  it('perde depois de todas as tentativas', () => {
    const s = new EscutaSession('PRAIA');
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      typeWord(s, 'PORTA');
      s.enter();
    }
    expect(s.status).toBe('lost');
  });
});

describe('palavras', () => {
  it('todas têm 5 letras sem acento e há bastante variedade', () => {
    expect(WORDS.length).toBeGreaterThan(150);
    for (const w of WORDS) expect(w).toMatch(/^[A-Z]{5}$/);
  });
  it('o sorteio não repete palavras recentes', () => {
    const pick = wordPicker();
    const seen = new Set(Array.from({ length: 20 }, pick));
    expect(seen.size).toBe(20);
  });
});
