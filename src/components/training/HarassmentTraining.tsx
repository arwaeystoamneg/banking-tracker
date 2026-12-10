"use client";

import { useEffect, useState } from "react";
import { useCurrentUser } from "@/components/providers/AuthProvider";
import {
  ATTESTATION,
  SECONDS_PER_SLIDE,
  TOTAL_MINUTES,
  TRAINING_MODULES,
  type TrainingModule,
} from "@/lib/training/harassmentModules";

interface Progress {
  done: string[];
  /** Furthest slide reached per module, so a closed module resumes there. */
  furthest: Record<string, number>;
  signedName?: string;
  signedAt?: string;
}

const EMPTY: Progress = { done: [], furthest: {} };
const storageKey = (userId: string) => `harassment-training:${userId}`;

function readProgress(userId: string): Progress {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Progress) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

function writeProgress(userId: string, progress: Progress) {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(progress));
  } catch {
    // Private window or blocked storage: progress lasts until the page closes.
  }
}

const formatMinutes = (minutes: number) => (minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`);

/**
 * The training drop-down under the top bar: a checklist of every module, each opening a full-screen player. It never
 * blocks the app (logging stays one tap away) and disappears once the final acknowledgement is signed.
 */
export function HarassmentTraining() {
  const user = useCurrentUser();
  const [progress, setProgress] = useState<Progress | null>(null);
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState<TrainingModule | null>(null);
  const [signing, setSigning] = useState(false);

  useEffect(() => {
    // Read after mount: storage only exists in the browser.
    const load = () => setProgress(readProgress(user.userId));
    load();
  }, [user.userId]);

  if (user.role === "demo" || !progress || progress.signedAt) return null;

  const save = (next: Progress) => {
    setProgress(next);
    writeProgress(user.userId, next);
  };
  const doneCount = progress.done.length;
  const allDone = TRAINING_MODULES.every((module) => progress.done.includes(module.id));
  const minutesLeft = TRAINING_MODULES.filter((module) => !progress.done.includes(module.id)).reduce((sum, module) => sum + module.minutes, 0);

  return (
    <div className="mx-auto mt-3 w-[calc(100%-2rem)] max-w-lg">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-left active:bg-amber-500/15"
      >
        <span className="min-w-0">
          <span className="block text-sm font-bold text-amber-200">Required: Sexual Harassment Prevention Training</span>
          <span className="block text-xs text-amber-100/80">
            {allDone ? "All modules complete · final acknowledgement needed" : `${doneCount} of ${TRAINING_MODULES.length} modules · about ${formatMinutes(minutesLeft)} left`}
          </span>
        </span>
        <span className="shrink-0 text-amber-200">{open ? "▴" : "▾"}</span>
      </button>

      {open ? (
        <div className="mt-2 space-y-2 rounded-2xl border border-border bg-surface p-3">
          <div className="h-2 overflow-hidden rounded-full bg-background">
            <div className="h-full rounded-full bg-amber-400" style={{ width: `${(doneCount / TRAINING_MODULES.length) * 100}%` }} />
          </div>
          <p className="text-xs text-muted">
            Estimated total time: {formatMinutes(TOTAL_MINUTES)}. Modules must be completed in order. Every slide has a {SECONDS_PER_SLIDE}-second minimum
            reading time, and every knowledge check needs 100%.
          </p>
          <ul className="divide-y divide-border">
            {TRAINING_MODULES.map((module, index) => {
              const done = progress.done.includes(module.id);
              const unlocked = index === 0 || progress.done.includes(TRAINING_MODULES[index - 1].id);
              const resumeAt = progress.furthest[module.id] ?? 0;
              return (
                <li key={module.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className={`text-sm ${unlocked ? "text-foreground" : "text-muted"}`}>
                      {done ? "✅ " : unlocked ? "" : "🔒 "}
                      {module.title}
                    </p>
                    <p className="text-xs text-muted">
                      {module.slides.length} slides · {module.quiz.length} questions · about {module.minutes} min
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!unlocked}
                    onClick={() => setPlaying(module)}
                    className="h-9 shrink-0 rounded-xl border border-border bg-surface-raised px-3 text-xs font-semibold text-foreground active:bg-neutral-800 disabled:opacity-40"
                  >
                    {done ? "Review" : resumeAt > 0 ? "Resume" : "Start"}
                  </button>
                </li>
              );
            })}
          </ul>
          {allDone ? (
            <button
              type="button"
              onClick={() => setSigning(true)}
              className="h-11 w-full rounded-xl bg-amber-500 text-sm font-bold text-black active:bg-amber-600"
            >
              Sign final acknowledgement
            </button>
          ) : null}
        </div>
      ) : null}

      {playing ? (
        <ModulePlayer
          module={playing}
          startAt={progress.done.includes(playing.id) ? 0 : (progress.furthest[playing.id] ?? 0)}
          onReached={(slide) => {
            if ((progress.furthest[playing.id] ?? 0) < slide) save({ ...progress, furthest: { ...progress.furthest, [playing.id]: slide } });
          }}
          onPassed={() => {
            const latest = readProgress(user.userId);
            save({ ...latest, done: [...new Set([...latest.done, playing.id])] });
          }}
          onClose={() => {
            setProgress(readProgress(user.userId));
            setPlaying(null);
          }}
        />
      ) : null}

      {signing ? (
        <Acknowledgement
          onSigned={(name) => {
            save({ ...progress, signedName: name, signedAt: new Date().toISOString() });
            setSigning(false);
          }}
          onClose={() => setSigning(false)}
        />
      ) : null}
    </div>
  );
}

function ModulePlayer({
  module,
  startAt,
  onReached,
  onPassed,
  onClose,
}: {
  module: TrainingModule;
  startAt: number;
  onReached: (slide: number) => void;
  onPassed: () => void;
  onClose: () => void;
}) {
  const [slide, setSlide] = useState(Math.min(startAt, module.slides.length - 1));
  const [secondsLeft, setSecondsLeft] = useState(SECONDS_PER_SLIDE);
  const [ticked, setTicked] = useState(false);
  const [phase, setPhase] = useState<"slides" | "quiz" | "passed">("slides");
  const [answers, setAnswers] = useState<(number | null)[]>(() => module.quiz.map(() => null));
  const [failed, setFailed] = useState<number | null>(null);

  useEffect(() => {
    if (phase !== "slides") return;
    const timer = setInterval(() => setSecondsLeft((value) => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [phase, slide]);

  const current = module.slides[slide];
  const last = slide === module.slides.length - 1;

  const next = () => {
    if (last) {
      setPhase("quiz");
      return;
    }
    setSlide(slide + 1);
    setSecondsLeft(SECONDS_PER_SLIDE);
    setTicked(false);
    onReached(slide + 1);
  };

  const submit = () => {
    const correct = module.quiz.filter((question, i) => answers[i] === question.answer).length;
    if (correct === module.quiz.length) {
      onPassed();
      setPhase("passed");
    } else {
      setFailed(Math.round((correct / module.quiz.length) * 100));
      setAnswers(module.quiz.map(() => null));
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-background">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <p className="min-w-0 truncate text-sm font-semibold text-foreground">{module.title}</p>
        <button type="button" onClick={onClose} className="h-9 shrink-0 px-2 text-sm text-muted-strong active:text-foreground">
          Save and exit
        </button>
      </div>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-lg space-y-4 px-4 py-6">
          {phase === "slides" ? (
            <>
              <p className="text-xs uppercase tracking-wide text-muted">
                Slide {slide + 1} of {module.slides.length}
              </p>
              <h2 className="text-xl font-semibold text-foreground">{current.heading}</h2>
              {current.body.map((paragraph) => (
                <p key={paragraph} className="leading-relaxed text-foreground/90">
                  {paragraph}
                </p>
              ))}
              <label className="flex items-start gap-3 rounded-xl border border-border bg-surface p-3 text-sm text-foreground">
                <input type="checkbox" checked={ticked} onChange={(event) => setTicked(event.target.checked)} className="mt-0.5 h-5 w-5" />
                I have read and understood the entire content of this slide.
              </label>
              <button
                type="button"
                disabled={secondsLeft > 0 || !ticked}
                onClick={next}
                className="h-12 w-full rounded-xl bg-amber-500 font-bold text-black active:bg-amber-600 disabled:bg-surface-raised disabled:text-muted"
              >
                {secondsLeft > 0 ? `Please continue reading (${secondsLeft}s)` : !ticked ? "Confirm you read this slide" : last ? "Begin knowledge check" : "Next"}
              </button>
            </>
          ) : phase === "quiz" ? (
            <>
              <h2 className="text-xl font-semibold text-foreground">Knowledge check</h2>
              <p className="text-sm text-muted">Answer every question. A score of 100% is required to complete this module.</p>
              {failed !== null ? (
                <p className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">
                  You scored {failed}%. A score of 100% is required. Your answers have been cleared; please retake the knowledge check.
                </p>
              ) : null}
              {module.quiz.map((question, qi) => (
                <fieldset key={question.question} className="space-y-2 rounded-xl border border-border bg-surface p-3">
                  <legend className="px-1 text-sm font-medium text-foreground">
                    {qi + 1}. {question.question}
                  </legend>
                  {question.options.map((option, oi) => (
                    <label key={option} className="flex items-start gap-3 text-sm text-foreground/90">
                      <input
                        type="radio"
                        name={`${module.id}-${qi}`}
                        checked={answers[qi] === oi}
                        onChange={() => setAnswers((current) => current.map((value, i) => (i === qi ? oi : value)))}
                        className="mt-0.5 h-5 w-5"
                      />
                      {option}
                    </label>
                  ))}
                </fieldset>
              ))}
              <button
                type="button"
                disabled={answers.some((answer) => answer === null)}
                onClick={submit}
                className="h-12 w-full rounded-xl bg-amber-500 font-bold text-black active:bg-amber-600 disabled:bg-surface-raised disabled:text-muted"
              >
                Submit answers
              </button>
            </>
          ) : (
            <>
              <p className="text-4xl">✅</p>
              <h2 className="text-xl font-semibold text-foreground">Module complete</h2>
              <ul className="space-y-2">
                {module.quiz.map((question) => (
                  <li key={question.question} className="rounded-xl border border-border bg-surface p-3 text-sm">
                    <p className="text-foreground">{question.question}</p>
                    <p className="text-emerald-300">{question.options[question.answer]}</p>
                    <p className="text-muted">{question.explain}</p>
                  </li>
                ))}
              </ul>
              <button type="button" onClick={onClose} className="h-12 w-full rounded-xl bg-amber-500 font-bold text-black active:bg-amber-600">
                Return to training
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Acknowledgement({ onSigned, onClose }: { onSigned: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [statement, setStatement] = useState("");
  const [warned, setWarned] = useState(false);
  const matches = statement.trim() === ATTESTATION;
  const validName = name.trim().split(/\s+/).length >= 2;

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-background">
      <div className="mx-auto max-w-lg space-y-4 px-4 py-6">
        <h2 className="text-xl font-semibold text-foreground">Final acknowledgement</h2>
        <p className="text-sm text-muted">Type the statement below exactly as written, including punctuation. Pasting is disabled.</p>
        <blockquote className="rounded-xl border border-border bg-surface p-3 text-sm italic text-foreground/90">{ATTESTATION}</blockquote>
        <textarea
          value={statement}
          onChange={(event) => setStatement(event.target.value)}
          onPaste={(event) => {
            event.preventDefault();
            setWarned(true);
          }}
          rows={5}
          className="w-full rounded-xl border border-border bg-surface p-3 text-sm text-foreground outline-none"
          placeholder="Type the acknowledgement statement"
        />
        {warned ? <p className="text-xs text-amber-300">Pasting is not permitted. Please type the statement.</p> : null}
        {statement && !matches ? <p className="text-xs text-muted">The statement doesn&apos;t match yet.</p> : null}
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Full legal name (first and last)"
          className="h-12 w-full rounded-xl border border-border bg-surface px-3 text-sm text-foreground outline-none"
        />
        <button
          type="button"
          disabled={!matches || !validName}
          onClick={() => onSigned(name.trim())}
          className="h-12 w-full rounded-xl bg-amber-500 font-bold text-black active:bg-amber-600 disabled:bg-surface-raised disabled:text-muted"
        >
          Sign and complete training
        </button>
        <button type="button" onClick={onClose} className="h-10 w-full text-sm text-muted-strong">
          Not now
        </button>
      </div>
    </div>
  );
}
