import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, Info, Loader2, Mic, MicOff, Send, Sparkles } from 'lucide-react';
import { api, ApiError } from '../services/api';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface AskMatchPanelProps {
  matchId: string;
}

interface QaItem {
  id: number;
  question: string;
  answer: string;
  unsupported: boolean;
}

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'Which bowler has the most wickets?',
  'How many runs were scored in the last over?',
  'What happened in the previous delivery?',
];

const UNSUPPORTED_ANSWER_TEXT = 'The current match data cannot answer that question.';

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaItem[]>([]);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceSupported = getSpeechRecognitionCtor() !== null;

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore teardown errors
      }
    };
  }, []);

  const submitQuestion = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (trimmed.length < 2) {
      setError('Enter at least 2 characters to ask a question.');
      return;
    }

    setAsking(true);
    setError(null);
    try {
      const res = await api.askMatch(matchId, trimmed);
      const unsupported = res.answer.trim() === UNSUPPORTED_ANSWER_TEXT;
      setHistory((prev) => [
        { id: Date.now(), question: trimmed, answer: res.answer, unsupported },
        ...prev,
      ]);
      setQuestion('');
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Service error: unable to fetch an answer right now.'
      );
    } finally {
      setAsking(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  const toggleVoice = () => {
    if (listening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop errors
      }
      setListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Voice input is not supported in this browser.');
      return;
    }

    setError(null);
    const recognition = new Ctor();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognitionRef.current = recognition;

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim() ?? '';
      if (transcript) {
        setQuestion(transcript);
        void submitQuestion(transcript);
      }
    };
    recognition.onerror = (event) => {
      setListening(false);
      if (event.error && event.error !== 'no-speech' && event.error !== 'aborted') {
        setError(`Voice input error (${event.error}). You can type your question instead.`);
      }
    };
    recognition.onend = () => {
      setListening(false);
    };

    try {
      setListening(true);
      recognition.start();
    } catch {
      setListening(false);
      setError('Unable to start microphone right now.');
    }
  };

  return (
    <div className="space-y-4">
      <section aria-label="Ask the Match" className="border-y border-white/10 bg-pitch-900/40 px-3 py-3.5">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-turf-400" aria-hidden="true" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-white">Ask the Match</h2>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
          Strictly grounded in persisted match statistics. Out-of-scope questions are refused instead of guessed.
        </p>

        <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
          <label htmlFor="ask-match-input" className="sr-only">
            Ask a question about the match
          </label>
          <input
            id="ask-match-input"
            type="text"
            maxLength={300}
            enterKeyHint="send"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={listening ? 'Listening… speak your question' : 'e.g. Who is the top scorer?'}
            className="flex-1 rounded border border-white/15 bg-pitch-950 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-turf-500 focus:outline-none focus:ring-1 focus:ring-turf-500"
          />
          {voiceSupported && (
            <button
              type="button"
              onClick={toggleVoice}
              disabled={asking}
              aria-pressed={listening}
              aria-label={listening ? 'Stop voice question' : 'Ask by voice'}
              title={listening ? 'Stop listening' : 'Ask by voice'}
              className={`inline-flex shrink-0 items-center justify-center rounded border px-2.5 py-2 transition focus:outline-none focus:ring-2 focus:ring-turf-400 disabled:opacity-50 ${
                listening
                  ? 'border-red-500/70 bg-red-950/60 text-red-300'
                  : 'border-white/15 bg-pitch-950 text-zinc-300 hover:border-turf-600 hover:text-white'
              }`}
            >
              {listening ? (
                <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Mic className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}
          <button
            type="submit"
            disabled={asking || question.trim().length < 2}
            className="inline-flex shrink-0 items-center gap-1.5 rounded bg-turf-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-400 disabled:cursor-not-allowed disabled:bg-pitch-800 disabled:text-zinc-500"
          >
            {asking ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{asking ? 'Checking…' : 'Ask'}</span>
          </button>
        </form>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {SUGGESTED_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={asking}
              onClick={() => void submitQuestion(q)}
              className="rounded border border-white/10 bg-pitch-950 px-2.5 py-1 text-[11px] text-zinc-300 transition hover:border-turf-700 hover:text-white focus:outline-none focus:ring-2 focus:ring-turf-400 disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 border-l-2 border-l-red-500 bg-red-950/40 px-2.5 py-2 text-xs text-red-200"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </section>

      {history.length > 0 && (
        <div className="divide-y divide-white/[0.06] border-b border-white/10" aria-live="polite">
          {history.map((item) => (
            <article
              key={item.id}
              className={`px-3 py-3 ${
                item.unsupported
                  ? 'border-l-2 border-l-amber-400/70 bg-amber-500/[0.03]'
                  : 'border-l-2 border-l-turf-400/80'
              }`}
            >
              <p className="text-xs font-semibold text-zinc-300">{item.question}</p>
              <div className="mt-1 flex items-start gap-1.5">
                {item.unsupported && (
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
                )}
                <p
                  className={`text-sm leading-relaxed ${
                    item.unsupported ? 'text-amber-200' : 'text-white'
                  }`}
                >
                  {item.answer}
                </p>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
