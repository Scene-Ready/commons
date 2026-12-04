import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  encodeFeedbackForm,
  FEEDBACK_FILE_TYPES,
  FEEDBACK_MAX_FILE_BYTES,
  FEEDBACK_MAX_FILES,
  FEEDBACK_MESSAGE_MAX_LENGTH,
  type FeedbackResult,
  type FeedbackType,
} from './index.js';

export interface FeedbackDialogProps {
  /** Controlled: the app's help or account menu sets it. */
  open: boolean;
  /** Called with `false` when the user closes the dialog. */
  onOpenChange(open: boolean): void;
  /** The route template (`/orgs/$orgSlug/schedules/$id`), never the filled-in URL. */
  route: string;
  /** The app's build label. */
  appVersion: string;
  /** Posts the form to the app's feedback route and returns what it answered. */
  onSubmit(form: FormData): Promise<FeedbackResult>;
}

const TYPES: { value: FeedbackType; label: string }[] = [
  { value: 'bug', label: 'Bug' },
  { value: 'feature_request', label: 'Feature request' },
  { value: 'question', label: 'Question' },
  { value: 'praise', label: 'Praise' },
  { value: 'complaint', label: 'Complaint' },
];

interface Draft {
  clientSubmissionId: string;
  type: FeedbackType | null;
  message: string;
  blocking: boolean;
  contactConsent: boolean;
  /** Belong to the draft: a retry re-sends them under the same id. */
  files: File[];
}

/** The count shows from here on, so the limit never comes as a surprise. */
const COUNT_FROM = FEEDBACK_MESSAGE_MAX_LENGTH * 0.9;

/** Characters as a user sees them (code points), as the Worker counts them; not UTF-16 units. */
const characters = (text: string) => Array.from(text).length;

const formatCount = (n: number) => n.toLocaleString('en-US');

function errorsIn(draft: Draft): { type: string | null; message: string | null } {
  return {
    type: draft.type === null ? 'Choose a type.' : null,
    message:
      draft.message.trim() === ''
        ? 'Write a message.'
        : characters(draft.message) > FEEDBACK_MESSAGE_MAX_LENGTH
          ? `Shorten your message to ${formatCount(FEEDBACK_MESSAGE_MAX_LENGTH)} characters or fewer.`
          : null,
  };
}

// Widened to string[] so a File's arbitrary `type` can be looked up in it.
const ACCEPTED_TYPES: readonly string[] = FEEDBACK_FILE_TYPES;

const TYPE_NAMES: Record<(typeof FEEDBACK_FILE_TYPES)[number], string> = {
  'image/png': 'PNG',
  'image/jpeg': 'JPEG',
  'image/webp': 'WebP',
  'application/pdf': 'PDF',
};
const typeNames = FEEDBACK_FILE_TYPES.map((type) => TYPE_NAMES[type]);
/** "PNG, JPEG, WebP or PDF" */
const TYPES_TEXT = `${typeNames.slice(0, -1).join(', ')} or ${typeNames.at(-1)}`;
/** "10 MB" */
const SIZE_TEXT = `${FEEDBACK_MAX_FILE_BYTES / (1024 * 1024)} MB`;

/** Adds the chosen files the Worker would take; says why each other one wasn't added. */
function addFiles(current: File[], chosen: File[]): { kept: File[]; refused: string[] } {
  const kept = [...current];
  const refused: string[] = [];
  for (const file of chosen) {
    if (!ACCEPTED_TYPES.includes(file.type)) refused.push(`${file.name} isn't a ${TYPES_TEXT}.`);
    else if (file.size > FEEDBACK_MAX_FILE_BYTES)
      refused.push(`${file.name} is over ${SIZE_TEXT}.`);
    else if (kept.length >= FEEDBACK_MAX_FILES) {
      refused.push(`${file.name} wasn't added: attach at most ${FEEDBACK_MAX_FILES} files.`);
    } else kept.push(file);
  }
  return { kept, refused };
}

function newDraft(): Draft {
  return {
    clientSubmissionId: crypto.randomUUID(),
    type: null,
    message: '',
    blocking: false,
    contactConsent: true,
    files: [],
  };
}

const SEND_FAILED = "Couldn't send your feedback. Check your connection and try again.";

/**
 * The in-app "Send feedback" form, as a modal `<dialog>`. Styled with the
 * design system's Tailwind utilities: the app adds this module to Tailwind's
 * sources (see the README), or the dialog renders unstyled.
 */
export function FeedbackDialog({
  open,
  onOpenChange,
  route,
  appVersion,
  onSubmit,
}: FeedbackDialogProps) {
  const ids = useId();
  const [draft, setDraft] = useState(newDraft);
  const [showErrors, setShowErrors] = useState(false);
  const [status, setStatus] = useState<'editing' | 'sending' | 'sent'>('editing');
  const [failure, setFailure] = useState<string | null>(null);
  const [refusals, setRefusals] = useState<string[]>([]);
  const done = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const firstField = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const pressedBackdrop = useRef(false);
  // A ref, not `status`: a second click can land before the re-render that disables Send.
  const sending = useRef(false);
  const update = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
  const errors = showErrors ? errorsIn(draft) : { type: null, message: null };
  const length = characters(draft.message);
  const showCount = length >= COUNT_FROM;

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const { type, files, ...rest } = draft;
    const found = errorsIn(draft);
    if (type === null || found.type || found.message) {
      setShowErrors(true);
      return;
    }
    const viewport = `${window.innerWidth}x${window.innerHeight}`;
    const form = encodeFeedbackForm(
      { ...rest, type, context: { route, appVersion, viewport } },
      files,
    );
    sending.current = true;
    setStatus('sending');
    setFailure(null);
    let result: FeedbackResult;
    try {
      result = await onSubmit(form);
    } catch {
      result = { ok: false, error: 'unavailable', message: SEND_FAILED };
    }
    sending.current = false;
    if (result.ok) {
      setDraft(newDraft());
      setShowErrors(false);
      setRefusals([]);
      setStatus('sent');
    } else {
      setFailure(result.message);
      setStatus('editing');
    }
  }

  function removeFile(index: number) {
    update({ files: draft.files.filter((_, i) => i !== index) });
    setRefusals([]); // a refusal such as "at most 3 files" may no longer hold
  }

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const { kept, refused } = addFiles(draft.files, Array.from(input.files ?? []));
    update({ files: kept });
    setRefusals(refused);
    input.value = ''; // so the same file can be chosen again after removing it
  }

  useEffect(() => {
    if (status === 'sent') done.current?.focus();
  }, [status]);

  // The app owns `open`; the dialog follows it, so focus moves in on open and back on close.
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      // The app may have closed the dialog on a confirmation itself: open on the fresh draft.
      setStatus((current) => (current === 'sent' ? 'editing' : current));
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      element.showModal();
      firstField.current?.focus();
    } else if (!open && element.open) {
      element.close();
      opener.current?.focus();
      opener.current = null;
    }
  }, [open]);

  /** The user closes the dialog. After a confirmation, the next open shows the fresh draft. */
  function close() {
    setStatus((current) => (current === 'sent' ? 'editing' : current));
    onOpenChange(false);
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${ids}-title`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        close();
      }}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onPointerDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // The panel fills the dialog, so a click on the dialog itself is on the backdrop. Both the
        // press and the release must be there: a text selection dragged out of the panel isn't one.
        if (event.target === event.currentTarget && pressedBackdrop.current) close();
        pressedBackdrop.current = false;
      }}
      className="m-auto w-full max-w-120 rounded-xl bg-elevated p-0 font-sans text-primary shadow-2xl backdrop:bg-black/50 transition-[opacity,scale] duration-(--duration-normal) ease-out starting:scale-95 starting:opacity-0 motion-reduce:transition-none"
    >
      <div className="flex flex-col">
        <div className="flex items-center justify-between gap-4 border-b border-border px-6 py-4">
          <h2 id={`${ids}-title`} className="text-xl font-semibold text-brand">
            Send feedback
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={close}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-brand hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring focus-visible:ring-4 focus-visible:ring-(--focus-ring-shadow) transition-colors duration-(--duration-fast) motion-reduce:transition-none"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              className="size-5"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {status === 'sent' ? (
          <div className="flex flex-col gap-4 p-6">
            <p className="text-base text-primary">Thanks: your feedback was sent.</p>
            <div className="flex justify-end">
              <button
                ref={done}
                type="button"
                onClick={close}
                className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-inverse hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring focus-visible:ring-4 focus-visible:ring-(--focus-ring-shadow) transition-colors duration-(--duration-fast) motion-reduce:transition-none"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form
            noValidate
            onSubmit={send}
            aria-busy={status === 'sending'}
            className="flex flex-col"
          >
            <div className="flex flex-col gap-5 p-6">
              <fieldset className="flex flex-col gap-1">
                <legend className="mb-1 text-sm font-medium text-primary">Type</legend>
                {TYPES.map(({ value, label }, index) => (
                  <label
                    key={value}
                    className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 text-base text-primary hover:bg-hover"
                  >
                    <input
                      ref={index === 0 ? firstField : undefined}
                      type="radio"
                      name={`${ids}-type`}
                      value={value}
                      checked={draft.type === value}
                      onChange={() => update({ type: value })}
                      className="size-5 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring focus-visible:ring-4 focus-visible:ring-(--focus-ring-shadow)"
                    />
                    {label}
                  </label>
                ))}
                {errors.type && (
                  <p className="mt-1 flex items-center gap-1 text-sm text-danger-fg">
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className="size-4 shrink-0"
                    >
                      <path d="M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm-.75 4h1.5v5h-1.5V6zm0 6.5h1.5V14h-1.5v-1.5z" />
                    </svg>
                    Error: {errors.type}
                  </p>
                )}
              </fieldset>
              <div className="flex flex-col gap-1">
                <label htmlFor={`${ids}-message`} className="text-sm font-medium text-primary">
                  Message
                </label>
                <textarea
                  id={`${ids}-message`}
                  rows={6}
                  value={draft.message}
                  readOnly={status === 'sending'}
                  onChange={(event) => update({ message: event.target.value })}
                  aria-invalid={errors.message ? true : undefined}
                  aria-describedby={
                    [showCount && `${ids}-count`, errors.message && `${ids}-message-error`]
                      .filter(Boolean)
                      .join(' ') || undefined
                  }
                  className="min-h-11 w-full rounded-md border border-border-input bg-input px-3 py-2 text-base text-primary placeholder:text-tertiary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring focus-visible:ring-4 focus-visible:ring-(--focus-ring-shadow) aria-invalid:border-2 aria-invalid:border-danger-mark aria-invalid:ring-3 aria-invalid:ring-(--danger-ring-shadow)"
                />
                {showCount && (
                  <p id={`${ids}-count`} className="text-right text-sm text-secondary">
                    {formatCount(length)} / {formatCount(FEEDBACK_MESSAGE_MAX_LENGTH)}
                  </p>
                )}
                {errors.message && (
                  <p
                    id={`${ids}-message-error`}
                    className="mt-1 flex items-center gap-1 text-sm text-danger-fg"
                  >
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className="size-4 shrink-0"
                    >
                      <path d="M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm-.75 4h1.5v5h-1.5V6zm0 6.5h1.5V14h-1.5v-1.5z" />
                    </svg>
                    Error: {errors.message}
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={`${ids}-files`} className="text-sm font-medium text-primary">
                  Attachments
                </label>
                <p id={`${ids}-files-hint`} className="text-sm text-secondary">
                  Up to {FEEDBACK_MAX_FILES} files, {SIZE_TEXT} each: {TYPES_TEXT}.
                </p>
                <input
                  id={`${ids}-files`}
                  type="file"
                  multiple
                  accept={FEEDBACK_FILE_TYPES.join(',')}
                  onChange={chooseFiles}
                  aria-describedby={[
                    `${ids}-files-hint`,
                    refusals.length > 0 && `${ids}-refusals`,
                    `${ids}-warning`,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  className="min-h-11 w-full text-sm text-primary file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-md file:border file:border-brand file:bg-transparent file:px-4 file:text-sm file:font-semibold file:text-brand hover:file:bg-secondary-fill hover:file:text-inverse file:transition-colors file:duration-(--duration-fast) motion-reduce:file:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring focus-visible:ring-4 focus-visible:ring-(--focus-ring-shadow)"
                />
                {draft.files.length > 0 && (
                  <ul className="flex flex-col gap-1">
                    {draft.files.map((file, index) => (
                      <li
                        key={`${index}-${file.name}`}
                        className="flex items-center justify-between gap-3 rounded-md bg-neutral-surface pl-3 text-sm text-primary"
                      >
                        <span className="truncate">{file.name}</span>
                        <button
                          type="button"
                          aria-label={`Remove ${file.name}`}
                          onClick={() => removeFile(index)}
                          className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-brand hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring focus-visible:ring-4 focus-visible:ring-(--focus-ring-shadow) transition-colors duration-(--duration-fast) motion-reduce:transition-none"
                        >
                          <svg
                            aria-hidden="true"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            className="size-4"
                          >
                            <path d="M6 6l12 12M18 6L6 18" />
                          </svg>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {refusals.length > 0 && (
                  <ul id={`${ids}-refusals`} className="flex flex-col gap-1">
                    {refusals.map((refusal, index) => (
                      <li key={index} className="flex items-center gap-1 text-sm text-danger-fg">
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 20 20"
                          fill="currentColor"
                          className="size-4 shrink-0"
                        >
                          <path d="M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm-.75 4h1.5v5h-1.5V6zm0 6.5h1.5V14h-1.5v-1.5z" />
                        </svg>
                        {refusal}
                      </li>
                    ))}
                  </ul>
                )}
                <p
                  id={`${ids}-warning`}
                  className="mt-1 rounded-md bg-warning-surface px-4 py-3 text-sm text-warning-fg"
                >
                  Don't include patient or incident details, in the message or in files.
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 text-base text-primary hover:bg-hover">
                  <input
                    type="checkbox"
                    checked={draft.blocking}
                    onChange={(event) => update({ blocking: event.target.checked })}
                    className="size-5 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring focus-visible:ring-4 focus-visible:ring-(--focus-ring-shadow)"
                  />
                  This is blocking my work
                </label>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 text-base text-primary hover:bg-hover">
                  <input
                    type="checkbox"
                    checked={draft.contactConsent}
                    onChange={(event) => update({ contactConsent: event.target.checked })}
                    className="size-5 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring focus-visible:ring-4 focus-visible:ring-(--focus-ring-shadow)"
                  />
                  OK to contact me about this
                </label>
              </div>
              {failure && (
                <p
                  role="alert"
                  className="rounded-md bg-danger-surface px-4 py-3 text-sm text-danger-fg"
                >
                  {failure}
                </p>
              )}
            </div>
            <div className="flex items-center justify-end gap-3 border-t border-border px-6 py-4">
              <button
                type="submit"
                disabled={status === 'sending'}
                className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-inverse hover:bg-accent-hover disabled:cursor-default disabled:bg-disabled disabled:text-disabled-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring focus-visible:ring-4 focus-visible:ring-(--focus-ring-shadow) transition-colors duration-(--duration-fast) motion-reduce:transition-none"
              >
                {status === 'sending' ? 'Sending…' : 'Send'}
              </button>
            </div>
          </form>
        )}
        <p role="status" className="sr-only">
          {status === 'sending' ? 'Sending your feedback…' : ''}
        </p>
      </div>
    </dialog>
  );
}
