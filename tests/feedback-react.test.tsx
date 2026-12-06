// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decodeFeedbackForm,
  FEEDBACK_MAX_FILE_BYTES,
  FEEDBACK_MESSAGE_MAX_LENGTH,
  type FeedbackPayload,
  type FeedbackResult,
} from '../src/feedback';
import { FeedbackDialog, type FeedbackDialogProps } from '../src/feedback/react';

afterEach(cleanup);

function renderDialog(props: Partial<FeedbackDialogProps> = {}) {
  const onSubmit = vi.fn<(form: FormData) => Promise<FeedbackResult>>(() =>
    Promise.resolve({ ok: true, id: 'fb_1' }),
  );
  const onOpenChange = vi.fn<(open: boolean) => void>();
  const utils = render(
    <FeedbackDialog
      open
      onOpenChange={onOpenChange}
      route="/orgs/$orgSlug/schedules/$id"
      appVersion="1.4.2"
      onSubmit={onSubmit}
      {...props}
    />,
  );
  // applyAccept: false, as a user switching the file picker to "All files" can.
  return { ...utils, onSubmit, onOpenChange, user: userEvent.setup({ applyAccept: false }) };
}

/** What the app's route would decode from the form `onSubmit` received. */
async function decoded(form: FormData): Promise<FeedbackPayload> {
  return (await decodedWithFiles(form)).payload;
}

async function decodedWithFiles(form: FormData) {
  const result = await decodeFeedbackForm(
    new Request('https://platform.sceneready.app/api/feedback', { method: 'POST', body: form }),
  );
  if (!result.ok) throw new Error(result.message);
  return {
    payload: result.payload,
    files: await Promise.all(
      result.files.map(async (file) => [file.name, file.type, await file.text()]),
    ),
  };
}

const png = (name: string, bytes = 'png bytes') => new File([bytes], name, { type: 'image/png' });

async function fillIn(
  user: ReturnType<typeof userEvent.setup>,
  message = 'The roster spins forever.',
) {
  await user.click(screen.getByLabelText('Bug'));
  await user.click(screen.getByLabelText('Message'));
  await user.paste(message);
}

describe('FeedbackDialog', () => {
  it('shows the five types, the message, both checkboxes and the sensitive-data warning', () => {
    renderDialog();

    expect(screen.getByRole('dialog', { name: 'Send feedback' })).toBeTruthy();
    for (const type of ['Bug', 'Feature request', 'Question', 'Praise', 'Complaint']) {
      const radio = screen.getByLabelText(type) as HTMLInputElement;
      expect(radio.type).toBe('radio');
      expect(radio.checked).toBe(false);
    }
    expect((screen.getByLabelText('Message') as HTMLElement).tagName).toBe('TEXTAREA');
    expect((screen.getByLabelText('This is blocking my work') as HTMLInputElement).checked).toBe(
      false,
    );
    expect((screen.getByLabelText('OK to contact me about this') as HTMLInputElement).checked).toBe(
      true,
    );
    expect(screen.getByText(/don't include patient or incident details/i)).toBeTruthy();
  });

  it('sends a form the app decodes back into the payload, with the route template, version and viewport', async () => {
    const { user, onSubmit } = renderDialog();

    await fillIn(user);
    await user.click(screen.getByLabelText('This is blocking my work'));
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const payload = await decoded(onSubmit.mock.calls[0]![0]);
    expect(payload).toEqual({
      clientSubmissionId: expect.any(String),
      type: 'bug',
      message: 'The roster spins forever.',
      blocking: true,
      contactConsent: true,
      context: {
        route: '/orgs/$orgSlug/schedules/$id',
        appVersion: '1.4.2',
        viewport: `${window.innerWidth}x${window.innerHeight}`,
      },
    });
    expect(payload.context.viewport).toMatch(/^\d+x\d+$/);
  });

  /** The text of the element that describes `field`: its error, next to it. */
  function descriptionOf(field: HTMLElement): string {
    const ids = field.getAttribute('aria-describedby') ?? '';
    return ids
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
  }

  it('refuses to send with no type or a blank message, and says why next to each field', async () => {
    const { user, onSubmit } = renderDialog();

    await user.click(screen.getByLabelText('Message'));
    await user.paste('   ');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('group', { name: 'Type' }).textContent).toContain('Choose a type.');
    const message = screen.getByLabelText('Message');
    expect(message.getAttribute('aria-invalid')).toBe('true');
    expect(descriptionOf(message)).toContain('Write a message.');
  });

  it('refuses a message over the limit, says so next to it, and shows the count', async () => {
    const { user, onSubmit } = renderDialog();

    await fillIn(user, 'x'.repeat(FEEDBACK_MESSAGE_MAX_LENGTH + 1));
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSubmit).not.toHaveBeenCalled();
    const message = screen.getByLabelText('Message');
    expect(descriptionOf(message)).toContain('Shorten your message to 10,000 characters or fewer.');
    expect(descriptionOf(message)).toContain('10,001 / 10,000');
  });

  it('shows the count from 9,000 characters, not at 8,999', async () => {
    const { user } = renderDialog();

    await fillIn(user, 'x'.repeat(8_999));
    expect(descriptionOf(screen.getByLabelText('Message'))).not.toContain('/ 10,000');
    await user.type(screen.getByLabelText('Message'), 'x');
    expect(descriptionOf(screen.getByLabelText('Message'))).toContain('9,000 / 10,000');
  });

  it('counts characters as the Worker does, so 10,000 emoji are within the limit', async () => {
    const { user, onSubmit } = renderDialog();

    await fillIn(user, '🚒'.repeat(FEEDBACK_MESSAGE_MAX_LENGTH));
    expect(descriptionOf(screen.getByLabelText('Message'))).toContain('10,000 / 10,000');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('sends a message exactly at the limit', async () => {
    const { user, onSubmit } = renderDialog();

    await fillIn(user, 'x'.repeat(FEEDBACK_MESSAGE_MAX_LENGTH));
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('reuses the draft id on a retry after a rejected send, and keeps the text with a generic error', async () => {
    const { user, onSubmit } = renderDialog();
    onSubmit.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await fillIn(user);
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      "Couldn't send your feedback. Check your connection and try again.",
    );
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe(
      'The roster spins forever.',
    );

    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).toHaveBeenCalledTimes(2);
    const [first, retry] = await Promise.all(onSubmit.mock.calls.map(([form]) => decoded(form)));
    expect(retry!.clientSubmissionId).toBe(first!.clientSubmissionId);
  });

  it("shows the Worker's message in an alert when the send is refused, and keeps the text", async () => {
    const { user } = renderDialog({
      onSubmit: () =>
        Promise.resolve({
          ok: false,
          error: 'unauthorized',
          message: 'Sign in again to send feedback.',
        }),
    });

    await fillIn(user);
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Sign in again to send feedback.');
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe(
      'The roster spins forever.',
    );
  });

  it('disables Send and announces the send while it is pending', async () => {
    let settle!: (result: FeedbackResult) => void;
    const onSubmit = vi.fn(() => new Promise<FeedbackResult>((resolve) => (settle = resolve)));
    const { user } = renderDialog({ onSubmit });

    await fillIn(user);
    await user.click(screen.getByRole('button', { name: 'Send' }));

    const sending = screen.getByRole('button', { name: /sending/i }) as HTMLButtonElement;
    expect(sending.disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toMatch(/sending your feedback/i);
    await user.click(sending);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    settle({ ok: true, id: 'fb_1' });
    await screen.findByRole('button', { name: 'Done' });
  });

  it('confirms a send with focus on Done, then starts a fresh draft with a new id', async () => {
    const { user, onSubmit } = renderDialog();

    await fillIn(user);
    await user.click(screen.getByRole('button', { name: 'Send' }));

    const done = await screen.findByRole('button', { name: 'Done' });
    await waitFor(() => expect(document.activeElement).toBe(done));
    expect(screen.getByText(/thanks/i)).toBeTruthy();

    await user.click(done);
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('');
    expect((screen.getByLabelText('Bug') as HTMLInputElement).checked).toBe(false);
    await fillIn(user, 'Second thought.');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    const [first, second] = await Promise.all(onSubmit.mock.calls.map(([form]) => decoded(form)));
    expect(second!.clientSubmissionId).not.toBe(first!.clientSubmissionId);
  });

  /** An app's menu button that opens the dialog, as an app mounts it. */
  function App({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Help
        </button>
        <FeedbackDialog
          open={open}
          onOpenChange={(next) => {
            onOpenChange(next);
            setOpen(next);
          }}
          route="/roster"
          appVersion="1.4.2"
          onSubmit={() => Promise.resolve({ ok: true, id: 'fb_1' })}
        />
      </>
    );
  }

  async function openFromMenu() {
    const onOpenChange = vi.fn<(open: boolean) => void>();
    const user = userEvent.setup();
    render(<App onOpenChange={onOpenChange} />);
    const opener = screen.getByRole('button', { name: 'Help' });
    await user.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Send feedback' }) as HTMLDialogElement;
    return { user, opener, dialog, onOpenChange };
  }

  it('opens as a modal dialog with focus on the first field', async () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal');
    const { dialog } = await openFromMenu();

    expect(showModal).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(true);
    expect(document.activeElement).toBe(screen.getByLabelText('Bug'));
    showModal.mockRestore();
  });

  it.each([
    ['Escape', async (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
    [
      'the close button',
      async (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole('button', { name: 'Close' })),
    ],
  ])('closes on %s and returns focus to the opener', async (_, close) => {
    const { user, opener, dialog, onOpenChange } = await openFromMenu();

    await close(user);

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  /** The panel's box: a press on the dialog outside it is on the backdrop, inside it on its padding. */
  function placePanel(dialog: HTMLDialogElement) {
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 100, y: 100, width: 480, height: 600 }),
    );
  }
  const backdrop = { clientX: 20, clientY: 20 };
  const padding = { clientX: 110, clientY: 110 }; // on the dialog element, inside its box

  it('closes on a click on the backdrop, not on one inside the panel', async () => {
    const { user, dialog, onOpenChange } = await openFromMenu();
    placePanel(dialog);

    await user.click(screen.getByLabelText('Message'));
    fireEvent.pointerDown(dialog, padding);
    fireEvent.click(dialog, padding);
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.pointerDown(dialog, backdrop);
    fireEvent.click(dialog, backdrop);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('stays open when a text selection is dragged out of the panel and released on the backdrop', async () => {
    const { dialog, onOpenChange } = await openFromMenu();
    placePanel(dialog);

    fireEvent.pointerDown(screen.getByLabelText('Message'));
    fireEvent.click(dialog, backdrop);

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('opens on a fresh draft when the app closed the confirmation itself', async () => {
    const user = userEvent.setup();
    const props = {
      onOpenChange: () => {},
      route: '/roster',
      appVersion: '1.4.2',
      onSubmit: () => Promise.resolve<FeedbackResult>({ ok: true, id: 'fb_1' }),
    };
    const { rerender } = render(<FeedbackDialog open {...props} />);
    await fillIn(user);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('button', { name: 'Done' });

    rerender(<FeedbackDialog open={false} {...props} />);
    rerender(<FeedbackDialog open {...props} />);

    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('');
  });

  it('keeps the draft and its id when closed without sending', async () => {
    const { user, opener } = await openFromMenu();

    await fillIn(user);
    await user.keyboard('{Escape}');
    await user.click(opener);

    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe(
      'The roster spins forever.',
    );
    expect((screen.getByLabelText('Bug') as HTMLInputElement).checked).toBe(true);
  });
});

describe('FeedbackDialog attachments', () => {
  const attachments = () => screen.getByLabelText('Attachments') as HTMLInputElement;

  it('has a labelled file input that accepts only the types the Worker takes', () => {
    renderDialog();

    expect(attachments().type).toBe('file');
    expect(attachments().accept).toBe('image/png,image/jpeg,image/webp,application/pdf');
    expect(attachments().multiple).toBe(true);
  });

  it('refuses a GIF, an 11 MB PNG and a fourth file, naming each, and never sends them', async () => {
    const { user, onSubmit } = renderDialog();
    await fillIn(user);

    await user.upload(attachments(), [
      new File(['gif'], 'spinner.gif', { type: 'image/gif' }),
      new File([new Uint8Array(11 * 1024 * 1024)], 'huge.png', { type: 'image/png' }),
      png('one.png'),
      png('two.png'),
      png('three.png'),
      png('four.png'),
    ]);

    const field = attachments().closest('div')!;
    expect(field.textContent).toContain("spinner.gif isn't a PNG, JPEG, WebP or PDF.");
    expect(field.textContent).toContain('huge.png is over 10 MB.');
    expect(field.textContent).toContain("four.png wasn't added: attach at most 3 files.");
    expect(screen.getByRole('button', { name: 'Remove one.png' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove four.png' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Send' }));
    const sent = await decodedWithFiles(onSubmit.mock.calls[0]![0]);
    expect(sent.files.map(([name]) => name)).toEqual(['one.png', 'two.png', 'three.png']);
  });

  it('takes a file of exactly 10 MB and refuses one a byte over', async () => {
    const { user } = renderDialog();

    await user.upload(attachments(), [
      new File([new Uint8Array(FEEDBACK_MAX_FILE_BYTES)], 'exact.png', { type: 'image/png' }),
      new File([new Uint8Array(FEEDBACK_MAX_FILE_BYTES + 1)], 'over.png', { type: 'image/png' }),
    ]);

    expect(screen.getByRole('button', { name: 'Remove exact.png' })).toBeTruthy();
    expect(attachments().closest('div')!.textContent).toContain('over.png is over 10 MB.');
  });

  it('clears a refusal once a file is removed', async () => {
    const { user } = renderDialog();
    await user.upload(attachments(), [
      png('one.png'),
      png('two.png'),
      png('three.png'),
      png('four.png'),
    ]);
    expect(attachments().closest('div')!.textContent).toContain('attach at most 3 files');

    await user.click(screen.getByRole('button', { name: 'Remove one.png' }));

    expect(attachments().closest('div')!.textContent).not.toContain('attach at most 3 files');
  });

  it('keeps the text and the other files when a file is refused, and removes a file by its named control', async () => {
    const { user } = renderDialog();
    await fillIn(user);
    await user.upload(attachments(), [png('one.png'), png('two.png')]);
    await user.upload(attachments(), [new File(['gif'], 'spinner.gif', { type: 'image/gif' })]);

    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe(
      'The roster spins forever.',
    );
    await user.click(screen.getByRole('button', { name: 'Remove one.png' }));

    expect(screen.queryByRole('button', { name: 'Remove one.png' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove two.png' })).toBeTruthy();
  });

  it('re-sends the same files under the same id on a retry after a rejected send', async () => {
    const { user, onSubmit } = renderDialog();
    onSubmit.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await fillIn(user);
    await user.upload(attachments(), [png('roster.png', 'first'), png('shift.png', 'second')]);

    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    const [first, retry] = await Promise.all(
      onSubmit.mock.calls.map(([form]) => decodedWithFiles(form)),
    );
    expect(first!.files).toEqual([
      ['roster.png', 'image/png', 'first'],
      ['shift.png', 'image/png', 'second'],
    ]);
    expect(retry!.files).toEqual(first!.files);
    expect(retry!.payload.clientSubmissionId).toBe(first!.payload.clientSubmissionId);
  });

  it('starts the next draft with no files after a successful send', async () => {
    const { user, onSubmit } = renderDialog();
    await fillIn(user);
    await user.upload(attachments(), [png('roster.png')]);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await user.click(await screen.findByRole('button', { name: 'Done' }));

    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    await fillIn(user, 'Second thought.');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect((await decodedWithFiles(onSubmit.mock.calls[1]![0])).files).toEqual([]);
  });

  it('shows the sensitive-data warning next to the attachments field', () => {
    renderDialog();

    const field = attachments().closest('div')!;
    expect(field.textContent).toMatch(/don't include patient or incident details/i);
  });
});

describe('FeedbackDialog styling', () => {
  const source = readFileSync('src/feedback/react.tsx', 'utf8'); // vitest runs from the repo root;
  const classes = [...source.matchAll(/className="([^"]*)"/g)].flatMap((match) =>
    match[1]!.split(/\s+/),
  );

  it('uses class names that are complete literals', () => {
    expect(source).not.toMatch(/className=\{/);
    expect(classes.length).toBeGreaterThan(20);
  });

  it('uses semantic tokens only: no primitive colours, hex values, pixel literals or dark: overrides', () => {
    // A palette step (`bg-navy-700`, `text-neutral-500`) or white/black. Semantic names that share a
    // palette's first word, such as `bg-neutral-surface`, are not steps.
    const primitive =
      /(^|:)(bg|text|border|outline|ring|accent|fill|stroke|from|to|via|divide|placeholder|caret|decoration|shadow)-((white|black)(\/|$)|(navy|red|gray|slate|zinc|neutral|stone|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d)/;
    const offending = classes.filter(
      (name) =>
        primitive.test(name) ||
        /#[0-9a-f]{3,8}/i.test(name) ||
        /\d+px/.test(name) ||
        name.startsWith('dark:') ||
        /(^|:)\w+-black/.test(name),
    );
    expect(offending).toEqual([]);
  });

  it('styles the dialog, buttons and message with the design-system component classes', () => {
    renderDialog();
    const dialog = screen.getByRole('dialog');

    expect(dialog.className).toMatch(/\bmodal-panel\b/);
    for (const button of Array.from(dialog.querySelectorAll('button'))) {
      const name = button.getAttribute('aria-label') ?? button.textContent;
      // The variant carries the focus ring and, on touch screens, the 44 px hit area.
      expect(button.className, name!).toMatch(/\bbtn-(primary|secondary|outline|ghost|danger)\b/);
    }
    expect(screen.getByLabelText('Message').className).toMatch(/\bfield-input\b/);
  });

  it('gives an icon-only button a 44 px square, as the modal close button needs', async () => {
    const { user } = renderDialog();
    await user.upload(
      screen.getByLabelText('Attachments'),
      new File(['png'], 'one.png', { type: 'image/png' }),
    );

    for (const name of ['Close', 'Remove one.png']) {
      expect(screen.getByRole('button', { name }).className, name).toMatch(/\bsize-11\b/);
    }
  });

  it('gives each control no class covers a visible focus ring and a 44 px target', () => {
    renderDialog();
    const controls = screen.getByRole('dialog').querySelectorAll<HTMLElement>('input');

    // Array.from: tsconfig's lib has DOM but not DOM.Iterable.
    for (const control of Array.from(controls)) {
      const name = control.getAttribute('aria-label') ?? control.textContent ?? control.id;
      // A radio or checkbox's 44 px target is its whole label; the input itself carries the ring.
      const target = control.matches('[type=radio], [type=checkbox]')
        ? control.closest('label')!
        : control;
      expect(target.className, name).toMatch(/\b(min-h-11|size-11)\b/);
      expect(control.className, name).toContain('focus-visible:outline-focus-ring');
    }
  });

  it('respects reduced motion wherever it animates', () => {
    // The component classes stop their own animations; the file picker's button is the one
    // element the dialog animates itself.
    const animated = source
      .split('\n')
      .filter((l) => /className="[^"]*\b(transition|animate-)/.test(l));
    expect(animated.length).toBeGreaterThan(0);
    for (const line of animated) {
      expect(line).toMatch(/motion-reduce:(file:)?transition-none/);
    }
  });
});
