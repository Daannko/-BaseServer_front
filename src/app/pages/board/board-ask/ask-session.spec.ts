import type { JSONContent } from '@tiptap/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import type { BoardNote } from '../board-note/board-note.data';
import { NoteRenderService } from '../board-note/note-render.service';
import { AskContext, AskEdit, AskReply, AskRequest, AskSession, SavedAsk, sourceOf } from './ask-session';
import { presetById, presetsFor } from './presets';

const p = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const code = (text: string): JSONContent => ({
  type: 'codeBlock',
  attrs: { language: 'java', fontSize: '14px' },
  content: [{ type: 'text', text }],
});
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const edit = (id: string, old: string | null, text: string, why: string | null = null): AskEdit => ({ id, old, text, why });

describe('AskSession', () => {
  let notes: BoardNote[];
  let requests: AskRequest[];
  let replies: Subject<AskReply>;
  let context: AskContext;

  const note = (id: string, content: JSONContent) =>
    ({ id, content, width: 600, options: { padding: 0 } }) as unknown as BoardNote;
  const text = (content: JSONContent): string[] =>
    content.content!.map((b) => (b.content ?? []).map((t) => t.text).join(''));
  const start = (selection: object | null = null, about = notes) => {
    const session = new AskSession(context, about.map((n) => sourceOf(n, selection)));
    session.instruction.set('fix');
    session.send();
    return session;
  };
  const reply = (...edits: AskEdit[]) => replies.next({ type: 'edit', message: '', edits });

  beforeEach(() => {
    requests = [];
    notes = [
      note('a', doc(p('Title'), code('one();\ntwo();\nthree();\nfour();'), p('End'))),
      note('b', doc(p('Other note'))),
    ];
    context = {
      render: TestBed.inject(NoteRenderService),
      prefs: { oldNoteFontSize: 20, codeBlockFontSize: null, codeBlockLanguage: null } as any,
      ask: (request) => {
        requests.push(request);
        return (replies = new Subject());
      },
      findNote: (id) => notes.find((n) => n.id === id),
    };
  });

  it('takes several fixes for several notes, each usable on its own', () => {
    const session = start();
    reply(edit('1', 'two();', 'TWO();', 'Wrong name'), edit('2', null, 'New'), edit('1', 'four();', ''));
    const [two, four, other] = session.fixes();
    expect(session.status()).toBe('AI suggests 3 changes');
    expect([two.why, two.look, other.look === null]).toEqual(['Wrong name', null, false]);

    const { content, failed } = session.applyTo(notes[0].content, [four]);
    expect(failed).toEqual([]);
    expect(text(content)).toEqual(['Title', 'one();\ntwo();\nthree();', 'End']);
    expect(text(session.applyTo(content, [two]).content)[1]).toBe('one();\nTWO();\nthree();');
    expect(session.settle([two, four], 'replaced')).toBeFalse();
    expect(session.settle([other], 'discarded')).toBeTrue();
  });

  it('puts a fix into a note edited in the meantime, unless its own lines were', () => {
    const session = start();
    reply(edit('1', 'two();', 'TWO();'), edit('1', 'End', 'The end'));
    const edited = doc(p('New first line'), p('Title'), code('one();\ntwo();\nthree(3);\nfour();'), p('End, or not'));
    const { content, failed } = session.applyTo(edited, session.fixes());
    expect(text(content)).toEqual(['New first line', 'Title', 'one();\nTWO();\nthree(3);\nfour();', 'End, or not']);
    expect(failed).toEqual([session.fixes()[1]]);
    expect(content.content![2].attrs!['fontSize']).toBe('14px');
  });

  it('puts a selection turned into a table into an edited note', () => {
    // "two();" in the code block: after the title (7) and "one();\n".
    const session = start({ type: 'text', anchor: 15, head: 21 }, [notes[0]]);
    expect(requests[0].parts[0].text).toContain('two();');
    expect(requests[0].parts[0].text).not.toContain('one();');
    reply(edit('1', null, '| A | B |\n|---|---|\n| 1 | 2 |'));
    const edited = doc(p('Title, longer'), code('one();\ntwo();\nthree();\nfour();'), p('End'));
    const { content, failed } = session.applyTo(edited, session.fixes());
    expect(failed).toEqual([]);
    expect(content.content!.map((b) => b.type)).toEqual(['paragraph', 'codeBlock', 'table', 'codeBlock', 'paragraph']);
    expect(text(content)[0]).toBe('Title, longer');
  });

  it('asks a follow-up about the note as it is by then', () => {
    const session = start({ type: 'text', anchor: 15, head: 21 }, [notes[0]]);
    replies.next({ type: 'answer', message: 'Calls two.', edits: [] });
    expect(session.status()).toBe('AI answered');
    notes[0].content = doc(p('A longer title'), code('one();\ntwo();\nthree();\nfour();'), p('End'));
    session.instruction.set('and now?');
    session.send();
    expect(requests[1].parts[0].text).toContain('two();');
    expect(requests[1].parts[0].before).toContain('A longer title');
    expect(requests[1].history.length).toBe(1);

    const answer = doc(p('Answer'));
    expect(text(session.withAnswer(session.parts()[0], answer)!)).toEqual([
      'A longer title', 'one();\ntwo();\nthree();\nfour();', 'Answer', 'End',
    ]);
  });

  it('sends a ready-made question without any typing, or with something added', () => {
    const session = new AskSession(context, [sourceOf(notes[0], null)]);
    expect(session.canSend()).toBeFalse();
    session.preset.set(presetById('facts'));
    session.send();
    expect(requests[0].instruction).toContain('Check every factual');
    reply(edit('1', 'two();', 'TWO();', 'Wrong name'));
    expect(session.question()).toBe('Fact check');
    expect(session.preset()).toBeNull();

    session.preset.set(presetById('explain'));
    session.instruction.set('only the loop');
    session.send();
    expect(requests[1].instruction).toContain('The user adds: only the loop');
    replies.next({ type: 'answer', message: 'It loops.', edits: [] });
    expect([session.question(), session.instruction()]).toEqual(['Explain: only the loop', '']);
  });

  it('offers questions about code only where there is code', () => {
    const ids = (...blocks: JSONContent[]) => presetsFor(blocks).map((x) => x.id);
    expect(ids(code('a();'))).toContain('bugs');
    expect(ids(code('a();'))).not.toContain('mistakes');
    expect(ids(p('Text'))).not.toContain('bugs');
    expect(ids(p('Text'), code('a();'))).toEqual(jasmine.arrayContaining(['bugs', 'mistakes']));
  });

  it('comes back as it was after a reload', () => {
    const session = start();
    reply(edit('1', 'two();', 'TWO();', 'Wrong name'), edit('1', 'four();', ''), edit('2', null, 'New'));
    session.settle([session.fixes()[1]], 'replaced');
    session.place.set({ x: 40, y: 90 });
    notes[0] = { ...notes[0], id: 'server-a' } as BoardNote;
    const saved: SavedAsk = JSON.parse(JSON.stringify(session.save()));

    const back = AskSession.restore(context, saved);
    expect(requests.length).toBe(1);
    expect(back.fixes().map((f) => f.state)).toEqual(['open', 'replaced', 'open']);
    expect(back.openGroups().map((g) => g.fixes.length)).toEqual([1, 1]);
    expect([back.question(), back.place()]).toEqual(['fix', { x: 40, y: 90 }]);
    expect(text(back.applyTo(notes[0].content, [back.fixes()[0]]).content)[1]).toContain('TWO();');
  });

  it('saves the lasting id of a note and asks again when the reply was still to come', () => {
    const session = start({ type: 'text', anchor: 15, head: 21 }, [notes[0]]);
    notes[0].serverId = 'server-a';
    const saved: SavedAsk = JSON.parse(JSON.stringify(session.save()));
    expect(saved.parts[0].noteId).toBe('server-a');

    const back = AskSession.restore(context, saved);
    expect([requests.length, back.waiting(), back.isSelection]).toEqual([2, true, true]);
    expect(requests[1]).toEqual(requests[0]);
    replies.next({ type: 'answer', message: 'Calls two.', edits: [] });
    expect(back.status()).toBe('AI answered');
  });

  it('keeps the style of a note it changes', () => {
    const style = { title: { size: 35 }, text: { size: 22 } };
    notes[0].content = { ...notes[0].content, attrs: { style } };
    const session = start();
    reply(edit('1', 'two();', 'TWO();'), edit('1', 'End', 'The end'));
    const { content } = session.applyTo(notes[0].content, session.fixes());
    expect(content.attrs!['style']).toEqual(style);
    const edited = { ...doc(p('Title 2'), ...notes[0].content.content!.slice(1)), attrs: { style } };
    expect(session.applyTo(edited, session.fixes()).content.attrs!['style']).toEqual(style);
    expect(session.fixes()[1].look!.size).toBe(22);
  });

  it('offers a change without a place for copying only', () => {
    const session = start();
    reply(edit('1', 'five();', 'FIVE();'), edit('2', 'Other note', 'Other note'));
    expect(session.fixes().length).toBe(1);
    expect(session.fixes()[0].result).toBeNull();
    expect(session.openFixes()).toEqual([]);
  });
});
