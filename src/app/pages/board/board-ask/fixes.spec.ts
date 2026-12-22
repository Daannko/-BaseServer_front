import { placeFix, rebase } from './fixes';

describe('placeFix', () => {
  const CODE = 'class A {\n    int a() {\n        return 1;\n    }\n    int b() {\n        return 1;\n    }\n}';

  it('replaces the piece and leaves the rest', () => {
    expect(placeFix(CODE, '    int b() {', '    long b() {')).toEqual({
      text: CODE.replace('int b', 'long b'),
      unsure: false,
    });
    expect(placeFix(CODE, 'not there', 'x')).toBeNull();
  });

  it('tells when the piece is there more than once', () => {
    const old = '        return 1;';
    const first = placeFix(CODE, old, '        return 2;')!;
    expect(first.unsure).toBeTrue();
    expect(first.text.indexOf('return 2;')).toBeLessThan(CODE.indexOf('int b'));
    const second = placeFix(CODE, old, '        return 2;', 1)!;
    expect(second.unsure).toBeFalse();
    expect(second.text.indexOf('return 2;')).toBeGreaterThan(CODE.indexOf('int b'));
  });

  it('deletes whole lines without leaving an empty one', () => {
    expect(placeFix('a\nb\nc', 'b', '')!.text).toBe('a\nc');
    expect(placeFix('a\nb', 'b', '')!.text).toBe('a');
    expect(placeFix('a b c', 'b', '')!.text).toBe('a  c');
  });

  it('forgives a code fence and wrong indentation', () => {
    expect(placeFix(CODE, '```java\nint a() {\n    return 1;\n```', '```java\nint a() {\n    return 3;\n```')!.text).toBe(
      CODE.replace('return 1', 'return 3'),
    );
  });
});

describe('rebase', () => {
  const lines = (text: string) => text.split(' ');
  const run = (base: string, changed: string, current: string) =>
    rebase(lines(base), lines(changed), lines(current))?.join(' ') ?? null;

  it('puts a change into text edited elsewhere', () => {
    expect(run('a b c d', 'a B c d', 'new a b c changed')).toBe('new a B c changed');
    expect(run('a b c d', 'a b c x d', 'a b2 c d e')).toBe('a b2 c x d e');
    expect(run('a b c d', 'a d', 'a b c d e')).toBe('a d e');
  });

  it('applies several changes one after another', () => {
    const base = 'a b c d e';
    const one = run(base, 'a B c d e', base)!;
    expect(run(base, 'a b c D1 D2 e', one)).toBe('a B c D1 D2 e');
    expect(run(base, 'a b C d e', one)).toBe('a B C d e');
  });

  it('refuses when the same lines were edited or are gone', () => {
    expect(run('a b c', 'a B c', 'a other c')).toBeNull();
    expect(run('a b c d', 'a X d', 'a b new c d')).toBeNull();
    expect(run('a b c d', 'a b new c d', 'a x d')).toBeNull();
  });

  it('does not take another line that reads the same', () => {
    expect(run('a } b c } d', 'a } b c }; d', 'a } x y z')).toBeNull();
  });
});
