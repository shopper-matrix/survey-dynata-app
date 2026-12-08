import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SurveyPage } from './SurveyPage';

const welcome = {
  done: false,
  welcome: {
    title: 'Riegelstudie',
    language: 'de',
    intro: 'Wir möchten wissen, wie Sie Riegel kaufen.',
    estimatedMinutes: 15,
    privacyNotice: 'Wir erheben keine Namen.',
    privacyPolicyUrl: 'https://example.com/privacy',
    botCheckSiteKey: null,
  },
};
const firstQuestion = {
  done: false,
  progress: 0,
  question: { code: 'A1', type: 'single_choice', text: 'Geschlecht', config: { options: [] } },
};

function stubApi(responses: Record<string, unknown>) {
  const fetchStub = vi.fn((input: string) => {
    const path = input.replace('/api/session/', '');
    return Promise.resolve(Response.json(responses[path] ?? { error: 'not_stubbed' }));
  });
  vi.stubGlobal('fetch', fetchStub);
  return fetchStub;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SurveyPage welcome (DSA-402)', () => {
  it('shows the introduction, length and privacy notice with Start as the main action', async () => {
    stubApi({ questions: welcome });
    render(<SurveyPage />);
    expect(await screen.findByRole('heading', { name: 'Riegelstudie' })).toBeDefined();
    expect(screen.getByText('About 15 minutes')).toBeDefined();
    expect(screen.getByText('Wir erheben keine Namen.')).toBeDefined();
    expect(
      screen.getByRole('link', { name: 'Read the full privacy policy' }).getAttribute('href'),
    ).toBe('https://example.com/privacy');
  });

  it('starts the survey and shows the first question', async () => {
    const fetchStub = stubApi({ questions: welcome, start: firstQuestion });
    render(<SurveyPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    expect(await screen.findByRole('heading', { name: 'Geschlecht' })).toBeDefined();
    expect(fetchStub).toHaveBeenCalledWith(
      '/api/session/start',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('follows the screen-out link when the respondent declines', async () => {
    stubApi({
      questions: welcome,
      decline: { done: true, outcome: 'screenout', redirectUrl: '/end?rst=2' },
    });
    const replace = vi.fn();
    vi.stubGlobal('location', { replace });
    render(<SurveyPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'No thanks' }));
    await vi.waitFor(
      () => {
        expect(replace).toHaveBeenCalledWith('/end?rst=2');
      },
      { timeout: 3000 },
    );
  });
});

describe('SurveyPage flow (DSA-404)', () => {
  const choice = (code: string, text: string) => ({
    done: false,
    progress: 50,
    question: {
      code,
      type: 'single_choice',
      text,
      config: {
        options: [
          { id: '1', label: 'Ja' },
          { id: '2', label: 'Nein' },
        ],
      },
    },
  });

  it('validates, saves each answer, shows the next question and finishes', async () => {
    let answered = 0;
    const replace = vi.fn();
    vi.stubGlobal('location', { replace });
    const fetchStub = vi.fn((input: string, init?: RequestInit) => {
      const path = input.replace('/api/session/', '');
      if (path === 'questions') return Promise.resolve(Response.json(choice('Q1', 'Erste Frage')));
      if (path === 'answers') {
        answered += 1;
        const body = answered === 1 ? choice('Q2', 'Zweite Frage') : { done: true };
        return Promise.resolve(Response.json(body));
      }
      if (path === 'finish') {
        return Promise.resolve(
          Response.json({ done: true, outcome: 'complete', redirectUrl: '/end?rst=1' }),
        );
      }
      return Promise.resolve(
        Response.json({ error: `unexpected ${path} ${String(init?.method)}` }, { status: 500 }),
      );
    });
    vi.stubGlobal('fetch', fetchStub);

    render(<SurveyPage />);
    expect(await screen.findByRole('heading', { name: 'Erste Frage' })).toBeDefined();
    expect(screen.getByRole('progressbar', { name: 'Survey progress' })).toBeDefined();

    // Next without an answer: friendly message, nothing sent.
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('alert').textContent).toBe('Please choose one answer.');
    expect(answered).toBe(0);

    await userEvent.click(screen.getByText('Ja'));
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'Zweite Frage' })).toBeDefined();
    const [, init] = fetchStub.mock.calls.find(([url]) => url.endsWith('answers')) ?? [];
    expect(JSON.parse(init?.body as string)).toEqual({
      questionCode: 'Q1',
      value: { optionId: '1' },
    });

    await userEvent.click(screen.getByText('Nein'));
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await vi.waitFor(
      () => {
        expect(replace).toHaveBeenCalledWith('/end?rst=1');
      },
      { timeout: 3000 },
    );
  });
});

describe('SurveyPage skippable open question', () => {
  it('offers Skip only when the server allows it, and sends an empty answer', async () => {
    const open = (skippable: boolean) => ({
      done: false,
      progress: 50,
      question: {
        code: 'D1',
        type: 'open_text',
        text: 'Warum?',
        config: {
          minLength: skippable ? 0 : 1,
          maxLength: 100,
          ...(skippable ? { skippable } : {}),
        },
      },
    });
    const fetchStub = stubApi({ questions: open(true), answers: open(false) });
    render(<SurveyPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    const calls = fetchStub.mock.calls as unknown as [string, RequestInit][];
    const [, init] = calls.find(([url]) => url.endsWith('answers')) ?? [];
    expect(JSON.parse(init?.body as string)).toMatchObject({
      questionCode: 'D1',
      value: { text: '' },
    });
    expect(await screen.findByRole('heading', { name: 'Warum?' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  });
});

describe('SurveyPage test respondents', () => {
  it('lets test respondents end at once and follows the end link', async () => {
    const replace = vi.fn();
    vi.stubGlobal('location', { replace });
    const question = {
      done: false,
      progress: 10,
      test: true,
      question: { code: 'A1', type: 'single_choice', text: 'Geschlecht', config: { options: [] } },
    };
    const fetchStub = stubApi({
      questions: question,
      'test-end': { done: true, outcome: 'complete', redirectUrl: '/end?rst=1' },
    });
    render(<SurveyPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Complete' }));
    const calls = fetchStub.mock.calls as unknown as [string, RequestInit][];
    const [, init] = calls.find(([url]) => url.endsWith('test-end')) ?? [];
    expect(JSON.parse(init?.body as string)).toEqual({ outcome: 'complete' });
    await vi.waitFor(
      () => {
        expect(replace).toHaveBeenCalledWith('/end?rst=1');
      },
      { timeout: 3000 },
    );
  });

  it('shows no test bar to real respondents', async () => {
    stubApi({ questions: firstQuestion });
    render(<SurveyPage />);
    expect(await screen.findByRole('heading', { name: 'Geschlecht' })).toBeDefined();
    expect(screen.queryByRole('group', { name: 'Test: end as' })).toBeNull();
  });
});

describe('SurveyPage languages (DSA-406)', () => {
  it('shows the interface in the language the server chose', async () => {
    stubApi({
      questions: { ...welcome, language: 'de', welcome: { ...welcome.welcome, language: 'de' } },
    });
    render(<SurveyPage />);
    expect(await screen.findByRole('button', { name: 'Starten' })).toBeDefined();
    expect(screen.getByText('Etwa 15 Minuten')).toBeDefined();
  });

  it('offers the survey languages and switches on request', async () => {
    const fetchStub = stubApi({
      questions: { ...welcome, language: 'de', languages: ['de', 'en'] },
      language: { ...welcome, language: 'en', languages: ['de', 'en'] },
    });
    render(<SurveyPage />);
    expect(await screen.findByRole('button', { name: 'Starten' })).toBeDefined();
    await vi.waitFor(() => {
      expect(document.documentElement.lang).toBe('de');
    });
    await userEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(await screen.findByRole('button', { name: 'Start' })).toBeDefined();
    await vi.waitFor(() => {
      expect(document.documentElement.lang).toBe('en');
    });
    expect(fetchStub).toHaveBeenCalledWith(
      '/api/session/language',
      expect.objectContaining({ body: JSON.stringify({ language: 'en' }) }),
    );
  });

  it('shows no language switch for a survey in one language', async () => {
    stubApi({ questions: { ...welcome, language: 'de', languages: ['de'] } });
    render(<SurveyPage />);
    expect(await screen.findByRole('button', { name: 'Starten' })).toBeDefined();
    expect(screen.queryByRole('group', { name: 'Sprache' })).toBeNull();
  });

  it('shows a question panel with its picture and text', async () => {
    stubApi({
      questions: {
        done: false,
        progress: 10,
        question: {
          code: 'F7a',
          type: 'single_choice',
          text: 'Which shelf is fastest?',
          panel: {
            imageUrl: '/media/shelves.webp',
            imageAlt: 'Four shelves',
            text: 'A: one world',
          },
          config: {
            options: [
              { id: '1', label: 'A' },
              { id: '2', label: 'B' },
            ],
          },
        },
      },
    });
    render(<SurveyPage />);
    expect(await screen.findByRole('img', { name: 'Four shelves' })).toBeDefined();
    expect(screen.getByText('A: one world')).toBeDefined();
  });

  it('shows picture cards with their explanation, selectable by tapping the card', async () => {
    stubApi({
      questions: {
        done: false,
        progress: 10,
        question: {
          code: 'F7a',
          type: 'single_choice',
          text: 'Which shelf is fastest?',
          config: {
            display: 'cards',
            options: [
              { id: '1', label: 'A', description: 'One bar world', imageUrl: '/media/a.webp' },
              { id: '2', label: 'B', description: 'By shelf', imageUrl: '/media/b.webp' },
            ],
          },
        },
      },
    });
    const { container } = render(<SurveyPage />);
    expect(await screen.findByText('One bar world')).toBeDefined();
    expect(container.querySelectorAll('img[src^="/media/"]')).toHaveLength(2);
    await userEvent.click(screen.getByText('By shelf'));
    expect(screen.getByRole('radio', { name: /B/ }).getAttribute('data-state')).toBe('checked');
  });

  it('says when more than one answer is allowed, and how many', async () => {
    const question = (type: string, config: Record<string, unknown>) => ({
      questions: {
        done: false,
        progress: 10,
        language: 'de',
        question: { code: 'Q', type, text: 'Frage', config },
      },
    });
    stubApi(question('multi_choice', { options: [{ id: '1', label: 'A' }], maxSelected: 3 }));
    const { unmount } = render(<SurveyPage />);
    expect(await screen.findByText('Bis zu 3 Antworten möglich.')).toBeDefined();
    unmount();

    stubApi(
      question('grid_multi', {
        rows: [{ id: 'r', label: 'R' }],
        columns: [{ id: 'c', label: 'C' }],
      }),
    );
    render(<SurveyPage />);
    expect(await screen.findByText('Mehrere Antworten pro Zeile möglich.')).toBeDefined();
  });

  it('lists the numbered key below the panel picture instead of above the drop-downs', async () => {
    stubApi({
      questions: {
        done: false,
        progress: 10,
        question: {
          code: 'F5',
          type: 'grid_single',
          text: 'Where do you look first?',
          panel: {
            imageUrl: '/media/plan.webp',
            imageAlt: 'Floor plan',
            legend: ['Fruit', 'Bread'],
          },
          config: {
            display: 'select',
            rows: [{ id: 'r', label: 'Protein bars' }],
            columns: [
              { id: '1', label: 'Fruit' },
              { id: '2', label: 'Bread' },
            ],
          },
        },
      },
    });
    render(<SurveyPage />);
    const key = await screen.findByRole('list');
    expect(
      within(key)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['1Fruit', '2Bread']);
    expect(screen.getByRole('combobox')).toBeDefined();
  });
});
