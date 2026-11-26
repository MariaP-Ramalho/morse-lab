import { saveResult } from '../../progress/history';
import { Beeper } from '../../audio/beeper';
import { MORSE, prettyCode } from '../../morse/alphabet';
import { normalize } from '../../morse/normalize';
import { unitMs } from '../../settings';
import { SPEED_NAMES, speedBand, type Speed } from '../../shared/results';
import { appHeader, ICONS } from '../../ui/components';
import { focusProgress } from '../../ui/progressScreen';
import { escutaRoundChart } from '../../ui/roundCharts';
import type { GameContext } from '../registry';
import { EscutaSession, MAX_ATTEMPTS, type TileState } from './session';
import { escutaModeSeg, onModeClick, speedControlHtml, wireSpeedControl } from './mode';
import { wordPicker } from './words.pt';

const STATE_LABEL: Record<TileState, string> = {
  correct: 'lugar certo',
  present: 'em outro lugar',
  absent: 'não tem',
};

const pick = wordPicker();

type SaveState = 'saved' | 'failed';
const SAVE_NOTE: Record<SaveState, string> = {
  saved: '<a href="#progresso" data-progress>ver progresso</a>',
  failed: 'Não foi possível salvar este jogo neste navegador.',
};

export function mountEscutaGame(ctx: GameContext): () => void {
  const { container, settings } = ctx;
  const beeper = new Beeper(settings.sound); // som de erro
  const player = new Beeper(true, 680); // a palavra secreta toca sempre, em outro tom

  container.innerHTML = `
    <div class="screen escuta">
      ${appHeader('Escuta')}

      <div class="toolbar">
        ${escutaModeSeg('palavra')}
        ${speedControlHtml(settings.escutaWpm)}
        <div class="seg" aria-label="Dica">
          <button data-hint="off">sem dica</button>
          <button data-hint="on">com dica</button>
        </div>
        <span class="toolbar-spacer"></span>
        <button class="btn ghost small" data-act="new">${ICONS.restart} nova palavra</button>
      </div>

      <div class="escuta-grid">
        <div class="card board-card">
          <div class="board"></div>
          <div class="message" aria-live="polite"></div>
        </div>

        <div class="side">
          <div class="card player">
            <button class="play-btn" data-act="play" aria-label="Ouvir a palavra">${ICONS.play}</button>
            <div class="player-text">
              <b class="player-title">Ouvir a palavra</b>
              <small><span class="len"></span> letras · <span class="player-note"></span></small>
            </div>
            <div class="play-progress"><div class="play-fill"></div></div>
          </div>

          <div class="card letters-card">
            <div class="card-label">Letras</div>
            <div class="letters"></div>
            <div class="letters-actions">
              <button class="btn ghost small" data-act="erase">⌫ apagar</button>
              <button class="btn primary small" data-act="enter">enviar <kbd>enter</kbd></button>
            </div>
            <div class="letters-legend">
              ${(['correct', 'present', 'absent'] as TileState[])
                .map((s) => `<span><i class="swatch ${s}"></i>${STATE_LABEL[s]}</span>`)
                .join('')}
            </div>
            <ul class="legend escuta-legend">
              <li><span class="legend-keys"><kbd>A</kbd>–<kbd>Z</kbd></span><span class="legend-action">digitar letra</span></li>
              <li><span class="legend-keys"><kbd>←</kbd><kbd>→</kbd></span><span class="legend-action">trocar de quadrado (ou clique nele)</span></li>
              <li><span class="legend-keys"><kbd>backspace</kbd></span><span class="legend-action">apagar</span></li>
              <li><span class="legend-keys"><kbd>enter</kbd></span><span class="legend-action">enviar palavra</span></li>
              <li><span class="legend-keys"><kbd>espaço</kbd></span><span class="legend-action">ouvir (1 vez por tentativa)</span></li>
            </ul>
          </div>
        </div>
      </div>
    </div>`;

  const $ = <T extends HTMLElement>(sel: string) => container.querySelector(sel) as T;
  const boardEl = $('.board');
  const messageEl = $('.message');
  const lettersEl = $('.letters');
  const playBtn = $('.play-btn');
  const playFill = $('.play-fill');

  let session: EscutaSession;
  let revealRow = -1; // linha que acabou de ser enviada (anima uma vez)
  let playTimer: number | undefined;
  let playRaf: number | undefined;
  let messageTimer: number | undefined;
  let chartCleanup: () => void = () => undefined;
  let disposed = false;
  /** Tentativa (índice da linha) em que a palavra já foi ouvida: só 1 vez por tentativa. */
  let heardRow = -1;
  /** Velocidade em que o último jogo terminado foi salvo (o usuário pode trocar na tela final). */
  let endedSpeed: Speed = speedBand(settings.escutaWpm);

  function blurFocus() {
    (document.activeElement as HTMLElement | null)?.blur();
  }

  // ---- reprodução da palavra ----
  /** Durante o jogo a palavra só pode ser ouvida uma vez por tentativa; no fim, à vontade. */
  function isLimited() {
    return session.status === 'playing';
  }

  function canPlay() {
    return !isLimited() || heardRow !== session.rows.length;
  }

  function updatePlayer() {
    const used = !canPlay();
    playBtn.classList.toggle('used', used);
    playBtn.setAttribute('aria-disabled', String(used));
    $('.player-title').textContent = used ? 'Já ouviu nesta tentativa' : 'Ouvir a palavra';
    $('.player-note').innerHTML = !isLimited()
      ? '<kbd>espaço</kbd> repete'
      : used
        ? 'envie um palpite para ouvir de novo'
        : '1 vez por tentativa · <kbd>espaço</kbd>';
  }

  /** Só toca quando o usuário pede (▶ ou espaço): nunca sozinho. */
  function play() {
    if (!canPlay()) {
      flash('Você já ouviu nesta tentativa: envie um palpite para ouvir de novo.');
      return;
    }
    stopPlayback();
    const codes = session.answer.split('').map((c) => MORSE[c]);
    const duration = player.playMorse(codes, unitMs(settings.escutaWpm));
    if (!duration) return;
    if (isLimited()) heardRow = session.rows.length;
    updatePlayer();
    playBtn.classList.add('playing');
    // Durante o jogo não dá para interromper (a única escuta da tentativa se perderia).
    playBtn.innerHTML = isLimited() ? ICONS.play : ICONS.stop;
    const start = performance.now();
    const loop = () => {
      const p = Math.min((performance.now() - start) / duration, 1);
      playFill.style.width = `${p * 100}%`;
      if (p < 1) playRaf = requestAnimationFrame(loop);
    };
    loop();
    playTimer = window.setTimeout(stopPlayback, duration);
  }

  function stopPlayback() {
    player.stopMorse();
    clearTimeout(playTimer);
    if (playRaf) cancelAnimationFrame(playRaf);
    playBtn.classList.remove('playing');
    playBtn.innerHTML = ICONS.play;
    playFill.style.width = '0%';
  }

  function togglePlay() {
    if (playBtn.classList.contains('playing')) {
      if (!isLimited()) stopPlayback();
    } else play();
  }

  // ---- rodada ----
  function newGame() {
    stopPlayback();
    chartCleanup();
    chartCleanup = () => undefined;
    session = new EscutaSession(pick());
    revealRow = -1;
    heardRow = -1;
    messageEl.innerHTML = '';
    messageEl.className = 'message';
    $('.len').textContent = String(session.length);
    render();
    updatePlayer();
    blurFocus();
  }

  function flash(text: string, shake = false) {
    clearTimeout(messageTimer);
    messageEl.className = 'message note';
    messageEl.textContent = text;
    if (shake) {
      const row = boardEl.querySelector('.row.current');
      row?.classList.remove('shake');
      void (row as HTMLElement | null)?.offsetWidth;
      row?.classList.add('shake');
    }
    messageTimer = window.setTimeout(() => {
      if (session.status === 'playing') messageEl.textContent = '';
    }, 1800);
  }

  function afterSubmit() {
    revealRow = session.rows.length - 1;
    render();
    updatePlayer(); // nova tentativa (ou fim de jogo): pode ouvir de novo
    if (session.status !== 'playing') {
      const won = session.status === 'won';
      const finished = session;
      endedSpeed = speedBand(settings.escutaWpm);
      const saved = saveResult({
        game: 'escuta',
        speed: endedSpeed,
        wpm: settings.escutaWpm,
        data: { won, attempts: session.rows.length, word: session.answer },
      });
      const st = saved.summary!;
      // Espera a animação das peças antes de mostrar o resultado.
      window.setTimeout(() => {
        if (!disposed && session === finished) showEnd(won, st.wins, st.played, st.streak, saved.stored ? 'saved' : 'failed');
      }, session.length * 120 + 350);
    }
  }

  function showEnd(won: boolean, wins: number, played: number, streak: number, save: SaveState) {
    clearTimeout(messageTimer);
    const code = session.answer
      .split('')
      .map((c) => prettyCode(MORSE[c]))
      .join('  ');
    messageEl.className = `message end ${won ? 'won' : 'lost'}`;
    messageEl.innerHTML = `
      <div class="end-title">${
        won
          ? `Acertou em ${session.rows.length}/${MAX_ATTEMPTS}!`
          : `A palavra era <b>${session.answer}</b>`
      }</div>
      <div class="end-code">${code}</div>
      <div class="end-stats">
        <span><b>${played}</b> ${played === 1 ? 'jogo' : 'jogos'}</span>
        <span><b>${played ? Math.round((wins / played) * 100) : 0}%</b> vitórias</span>
        <span><b>${streak}</b> seguidas</span>
      </div>
      <p class="save-note">${SAVE_NOTE[save]}</p>
      ${save === 'saved' ? '<div class="round-chart"></div>' : ''}
      <div class="actions">
        <button class="btn primary" data-act="new">${ICONS.restart} nova palavra <kbd>enter</kbd></button>
        <button class="btn ghost" data-act="play">${ICONS.headphones} ouvir de novo</button>
      </div>`;
    if (save === 'saved') {
      chartCleanup = escutaRoundChart($('.round-chart'), {
        speed: endedSpeed,
        speedName: SPEED_NAMES[endedSpeed],
        won,
        attempts: session.rows.length,
      });
    }
  }

  // ---- renderização ----
  function tile(letter: string, state: string, extra = '', delay?: number, slot?: number) {
    const style = delay !== undefined ? ` style="animation-delay:${delay}ms"` : '';
    const slotAttr = slot !== undefined ? ` data-slot="${slot}"` : '';
    const code = settings.letrasHint && letter && MORSE[letter] ? prettyCode(MORSE[letter]) : '';
    return `<div class="tile ${state} ${extra}"${style}${slotAttr}><span class="tile-letter">${letter}</span><span class="tile-code">${code}</span></div>`;
  }

  function render() {
    const len = session.length;
    let html = '';
    for (let r = 0; r < MAX_ATTEMPTS; r++) {
      const done = session.rows[r];
      if (done) {
        const reveal = r === revealRow;
        html += `<div class="row">${done.word
          .split('')
          .map((c, i) => tile(c, done.states[i], reveal ? 'reveal' : '', reveal ? i * 120 : undefined))
          .join('')}</div>`;
      } else if (r === session.rows.length && session.status === 'playing') {
        let tiles = '';
        for (let i = 0; i < len; i++) {
          const c = session.slots[i];
          const state = [c ? 'filled' : 'empty', i === session.cursor ? 'active' : ''].join(' ');
          tiles += tile(c, state, '', undefined, i);
        }
        html += `<div class="row current">${tiles}</div>`;
      } else {
        html += `<div class="row">${Array.from({ length: len }, () => tile('', 'empty')).join('')}</div>`;
      }
    }
    boardEl.innerHTML = html;
    revealRow = -1;
    renderLetters();
  }

  function renderLetters() {
    lettersEl.innerHTML = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
      .split('')
      .map((c) => {
        const code = settings.letrasHint ? `<span>${prettyCode(MORSE[c])}</span>` : '';
        return `<button class="key ${session.letterStates[c] ?? ''}" data-letter="${c}"><b>${c}</b>${code}</button>`;
      })
      .join('');
    lettersEl.classList.toggle('no-hint', !settings.letrasHint);
  }

  function renderHintSeg() {
    container.querySelectorAll<HTMLElement>('[data-hint]').forEach((b) => {
      b.classList.toggle('active', (b.dataset.hint === 'on') === settings.letrasHint);
    });
  }

  // ---- digitação ----
  function typeLetter(letter: string) {
    if (session.status !== 'playing') return;
    if (session.type(letter) === 'full') {
      flash('A linha está cheia: envie ou apague.', true);
      return;
    }
    render();
  }

  function erase() {
    session.backspace();
    render();
  }

  function deleteLetter() {
    session.delete();
    render();
  }

  function selectSlot(index: number) {
    if (session.status !== 'playing') return;
    session.select(index);
    render();
  }

  function moveCursor(delta: number) {
    if (session.status !== 'playing') return;
    session.move(delta);
    render();
  }

  function submit() {
    if (session.status !== 'playing') return newGame();
    const res = session.enter();
    if (res === 'submitted') afterSubmit();
    else if (res === 'incomplete') {
      beeper.error();
      render(); // o cursor vai para o primeiro quadrado vazio
      flash(`Preencha os ${session.length} quadrados.`, true);
    }
  }

  // ---- interface ----
  const onClick = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-progress]')) {
      focusProgress({ game: 'escuta', speed: endedSpeed });
      return; // o link segue para #progresso
    }
    if (onModeClick(e.target as HTMLElement)) return;
    const slot = (e.target as HTMLElement).closest<HTMLElement>('.row.current [data-slot]');
    if (slot) {
      selectSlot(Number(slot.dataset.slot));
      return;
    }
    const btn = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!btn) return;
    if (btn.dataset.act === 'menu') {
      ctx.exit();
      return;
    }
    if (btn.dataset.letter) typeLetter(btn.dataset.letter);
    else if (btn.dataset.act === 'erase') erase();
    else if (btn.dataset.act === 'enter') submit();
    else if (btn.dataset.act === 'play') togglePlay();
    else if (btn.dataset.act === 'new') newGame();
    else if (btn.dataset.hint) {
      ctx.updateSettings({ letrasHint: btn.dataset.hint === 'on' });
      renderHintSeg();
      render();
    }
    blurFocus();
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.repeat && e.key === ' ')) return;
    if (e.key === ' ') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      erase();
    } else if (e.key === 'Delete') {
      e.preventDefault();
      deleteLetter();
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      moveCursor(e.key === 'ArrowLeft' ? -1 : 1);
    } else if (e.key.length === 1) {
      // Aceita letras com acento (ç → C, á → A).
      const letter = normalize(e.key);
      if (/^[A-Z]$/.test(letter)) {
        e.preventDefault();
        typeLetter(letter);
      }
    }
  };

  // Mudar a velocidade não toca a palavra: isso gastaria a escuta da tentativa.
  wireSpeedControl(container, (wpm) => {
    ctx.updateSettings({ escutaWpm: wpm });
    blurFocus();
  });

  container.addEventListener('click', onClick);
  window.addEventListener('keydown', onKey);
  renderHintSeg();
  newGame();

  return () => {
    disposed = true;
    stopPlayback();
    chartCleanup();
    chartCleanup = () => undefined;
    clearTimeout(messageTimer);
    beeper.stop();
    container.removeEventListener('click', onClick);
    window.removeEventListener('keydown', onKey);
    container.innerHTML = '';
  };
}
