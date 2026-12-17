/**
 * Voz na conversa: ditado (a pessoa fala e o texto aparece na caixa de mensagem) e leitura das
 * respostas em voz alta. As duas coisas são feitas pelo próprio navegador (Web Speech API): o Áurea
 * não grava, não envia e não guarda áudio, só o texto que a pessoa decide mandar.
 */

const LANG = 'pt-BR';

// ---------- Ditado ----------

interface RecognitionResult {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** O navegador tem reconhecimento de fala. No iPhone, o objeto pode existir e mesmo assim não ouvir. */
export const canListen = (): boolean => recognitionCtor() !== null;

/** Por que o ditado terminou. */
export type ListenEnd = 'ok' | 'silencio' | 'bloqueado' | 'sem_microfone' | 'sem_rede' | 'falhou';

export interface Listening {
  /** Para de ouvir e fica com o que já foi entendido. */
  stop(): void;
}

/** Quanto tempo esperar pela primeira palavra antes de concluir que o aparelho não está ouvindo. */
const DEAF_AFTER_MS = 12_000;
/** Parar o microfone antes disso, sem ter falado, é desistir: não merece recado. */
const CHANGED_MIND_MS = 2_500;

const ERROR_TO_END: Record<string, ListenEnd> = {
  'no-speech': 'silencio',
  'not-allowed': 'bloqueado',
  'service-not-allowed': 'bloqueado',
  'audio-capture': 'sem_microfone',
  network: 'sem_rede',
};

/**
 * Começa a ouvir. `onText` recebe o que foi entendido até agora (muda enquanto a pessoa fala) e
 * `onEnd` avisa quando acabou, sozinho numa pausa ou porque a pessoa parou.
 */
export function listen(onText: (text: string) => void, onEnd: (why: ListenEnd) => void): Listening | null {
  const Ctor = recognitionCtor();
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.lang = LANG;
  // Uma fala por vez: termina sozinho na pausa. O modo contínuo repete palavras em alguns Android.
  rec.continuous = false;
  rec.interimResults = true;
  rec.maxAlternatives = 1;

  const startedAt = Date.now();
  let heard = false;
  let gaveUp = false;
  let failure: ListenEnd | null = null;
  let over = false;

  const finish = () => {
    if (over) return;
    over = true;
    clearTimeout(deaf);
    onEnd(failure ?? (heard || gaveUp ? 'ok' : 'silencio'));
  };

  // No app instalado no iPhone o reconhecimento pode ligar e nunca devolver nada, nem um erro.
  const deaf = setTimeout(() => {
    if (heard) return;
    failure = 'falhou';
    try {
      rec.abort();
    } catch {
      // Já tinha parado.
    }
    finish();
  }, DEAF_AFTER_MS);

  rec.onresult = (event) => {
    // Monta sempre a partir da lista inteira: somar pedaço por pedaço duplica palavras em alguns aparelhos.
    let text = '';
    for (let i = 0; i < event.results.length; i++) text += event.results[i][0].transcript;
    text = text.replace(/\s+/g, ' ').trim();
    if (!text) return;
    heard = true;
    onText(text);
  };
  rec.onerror = (event) => {
    if (event.error === 'aborted') return;
    failure = ERROR_TO_END[event.error] ?? 'falhou';
  };
  rec.onend = finish;

  try {
    rec.start();
  } catch {
    clearTimeout(deaf);
    return null;
  }

  return {
    stop() {
      if (!heard && Date.now() - startedAt < CHANGED_MIND_MS) gaveUp = true;
      try {
        rec.stop();
      } catch {
        finish();
      }
    },
  };
}

// ---------- Leitura em voz alta ----------

export const canSpeak = (): boolean =>
  typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

/** Nomes de vozes femininas em português que os aparelhos costumam trazer; a Áurea prefere uma delas. */
const FEMININE = /luciana|francisca|maria|fernanda|let[ií]cia|thalita|vit[óo]ria|camila|joana|catarina|in[êe]s/i;
const BETTER = /natural|premium|enhanced|aprimorad|neural/i;

function pickVoice(): SpeechSynthesisVoice | null {
  let best: SpeechSynthesisVoice | null = null;
  let bestScore = 0;
  for (const voice of window.speechSynthesis.getVoices()) {
    const lang = voice.lang.replace('_', '-').toLowerCase();
    if (!lang.startsWith('pt')) continue;
    let score = lang === 'pt-br' ? 10 : 5;
    if (BETTER.test(voice.name)) score += 3;
    if (FEMININE.test(voice.name)) score += 2;
    if (voice.localService) score += 1;
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return best;
}

/** O que não deve ser lido: figurinhas (o aparelho leria o nome delas) e marcações de texto. */
function forSpeech(text: string): string {
  return text
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu, '')
    .replace(/\*\*/g, '')
    .replace(/(\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})/g, '$1 às $2')
    .replace(/\s*[–—]\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Separa o texto em frases. Só conta como fim de frase a pontuação seguida de espaço, para não
 * partir "10.5" nem um horário. O último pedaço pode estar incompleto (sem pontuação no fim).
 */
function sentences(text: string): { pieces: string[]; complete: number } {
  const boundary = /[.!?…]+[)"'”’]*\s+|\n+/g;
  const pieces: string[] = [];
  let from = 0;
  while (boundary.exec(text)) {
    pieces.push(text.slice(from, boundary.lastIndex));
    from = boundary.lastIndex;
  }
  const complete = from;
  if (from < text.length) pieces.push(text.slice(from));
  return { pieces, complete };
}

/** Muda a cada leitura nova ou interrompida; fala de uma leitura antiga não mexe na atual. */
let session = 0;
/** Os navegadores perdem os eventos de uma fala que o coletor de lixo levou: elas ficam guardadas aqui. */
const alive = new Set<SpeechSynthesisUtterance>();

function utter(text: string, onSettled?: () => void): void {
  const synth = window.speechSynthesis;
  const utterance = new SpeechSynthesisUtterance(text);
  const voice = pickVoice();
  if (voice) utterance.voice = voice;
  utterance.lang = voice?.lang.replace('_', '-') ?? LANG;
  const settle = () => {
    if (!alive.delete(utterance)) return;
    onSettled?.();
  };
  utterance.onend = settle;
  utterance.onerror = settle;
  alive.add(utterance);
  // O Chrome às vezes fica em pausa depois de uma interrupção.
  synth.resume();
  synth.speak(utterance);
}

/** Interrompe qualquer leitura em andamento. */
export function stopSpeaking(): void {
  if (!canSpeak()) return;
  session++;
  alive.clear();
  // Só cancela se houver o que cancelar: no iPhone, cancelar e falar em seguida pode engolir a fala nova.
  const synth = window.speechSynthesis;
  if (synth.speaking || synth.pending) synth.cancel();
}

/**
 * No iPhone o navegador só fala depois que uma fala começou dentro de um toque da pessoa. Chamado no
 * toque de enviar, deixa a resposta (que chega segundos depois) poder ser lida.
 */
export function unlockSpeech(): void {
  if (!canSpeak()) return;
  const utterance = new SpeechSynthesisUtterance(' ');
  utterance.volume = 0;
  window.speechSynthesis.speak(utterance);
}

export interface Reader {
  /** Recebe o texto inteiro da resposta até agora; lê as frases novas que já estão completas. */
  feed(text: string, done: boolean): void;
  /** O servidor descartou um trecho e recomeçou a partir de `text`. */
  restart(text: string): void;
}

/**
 * Lê uma resposta em voz alta, frase por frase, inclusive enquanto ela ainda está chegando. Falas
 * curtas também evitam o corte que alguns navegadores fazem em textos longos. `onDone` avisa quando
 * a leitura terminou; não é chamado se ela for interrompida por `stopSpeaking`.
 */
export function startReading(onDone: () => void): Reader | null {
  if (!canSpeak()) return null;
  stopSpeaking();
  const mine = session;
  let spoken = 0;
  let queued = 0;
  let closed = false;
  let over = false;
  let watch: ReturnType<typeof setInterval> | undefined;

  const done = () => {
    if (over) return;
    over = true;
    clearInterval(watch);
    if (mine === session) onDone();
  };

  const settle = () => {
    if (mine !== session) return;
    queued--;
    if (queued <= 0 && closed) done();
  };

  return {
    feed(text, isLast) {
      if (mine !== session || closed) return;
      const { pieces, complete } = sentences(text.slice(spoken));
      // Enquanto a resposta chega, o último pedaço pode ser uma frase pela metade: fica para depois.
      const ready = isLast ? pieces : pieces.slice(0, complete === text.length - spoken ? pieces.length : -1);
      for (const piece of ready) {
        const clean = forSpeech(piece);
        if (!clean) continue;
        queued++;
        utter(clean, settle);
      }
      spoken = isLast ? text.length : spoken + complete;
      if (isLast) {
        closed = true;
        if (queued <= 0) return done();
        // Alguns aparelhos não avisam quando a fala termina: confere de tempos em tempos.
        const synth = window.speechSynthesis;
        watch = setInterval(() => {
          if (mine !== session) clearInterval(watch);
          else if (!synth.speaking && !synth.pending) done();
        }, 700);
      }
    },
    restart(text) {
      if (mine !== session || closed || spoken <= text.length) return;
      // Frases do trecho descartado que ainda estavam na fila não são mais lidas.
      spoken = text.length;
      queued = 0;
      alive.clear();
      window.speechSynthesis.cancel();
    },
  };
}
