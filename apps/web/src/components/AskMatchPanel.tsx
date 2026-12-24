import { useState, type FormEvent } from 'react';
import { Send, Sparkles } from 'lucide-react';
import { api, ApiError } from '../services/api';

interface AskMatchPanelProps {
  matchId: string;
}

interface QaItem {
  id: number;
  question: string;
  answer: string;
}

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'Which bowler has taken the most wickets?',
  'How many runs were scored in the last over?',
  'What happened in the previous delivery?',
];

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaItem[]>([]);

  const submitQuestion = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (trimmed.length < 2) return;

    setAsking(true);
    setError(null);
    try {
      const res = await api.askMatch(matchId, trimmed);
      setHistory((prev) => [{ id: Date.now(), question: trimmed, answer: res.answer }, ...prev]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not fetch answer right now.');
    } finally {
      setAsking(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-pitch-800 bg-pitch-900/50 p-4">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-turf-400" aria-hidden="true" />
          <h2 className="text-sm font-bold text-white">Ask the Match</h2>
        </div>
        <p className="mt-1 text-xs text-zinc-400">
          Answers are strictly grounded in live persisted match data. Unsupported questions are refused instead of guessed.
        </p>

        <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
          <label htmlFor="ask-match-input" className="sr-only">
            Ask a question about the match
          </label>
          <input
            id="ask-match-input"
            type="text"
            maxLength={300}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask e.g. Who is the top scorer?"
            className="flex-1 rounded-md border border-pitch-700 bg-pitch-950 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-turf-500 focus:outline-none focus:ring-1 focus:ring-turf-500"
          />
          <button
            type="submit"
            disabled={asking || question.trim().length < 2}
            className="inline-flex items-center gap-1.5 rounded-md bg-turf-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-400 disabled:cursor-not-allowed disabled:bg-zinc-700"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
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
              className="rounded-full border border-pitch-700 bg-pitch-850 px-2.5 py-1 text-[11px] text-zinc-300 transition hover:border-turf-700 hover:text-white focus:outline-none focus:ring-2 focus:ring-turf-500 disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>

        {error && (
          <p role="alert" className="mt-3 text-xs text-red-400">
            {error}
          </p>
        )}
      </div>

      {history.length > 0 && (
        <div className="space-y-2.5" aria-live="polite">
          {history.map((item) => (
            <article
              key={item.id}
              className="rounded-lg border border-pitch-800 bg-pitch-900/40 p-3.5"
            >
              <p className="text-xs font-semibold text-zinc-300">{item.question}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-white">{item.answer}</p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
