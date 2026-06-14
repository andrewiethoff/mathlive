import type { MathfieldElement } from '../../src/public/mathfield-element';

import { test, expect } from '@playwright/test';

//
// Regression: `\pmod`'s body must be an editable placeholder slot.
//
// Symptom (downstream tracking: TexEd U3 / QA F9): when `\pmod{\placeholder{}}`
// is present and the placeholder is selected, typing is silently ignored (the
// latex is unchanged / the selection collapses), and Tab+type lands the char
// *outside* the body (e.g. `\pmod{\placeholder{}}z`). `\pmod`'s argument is not
// modeled as a real editable placeholder slot, unlike other single-argument
// commands (`\sqrt`, `\overline`, ...).
//
// Both entry paths are covered because they exercise *different* code paths and
// a fix that satisfies only one can leave the other broken:
//   (a) loaded LaTeX via `setValue('\pmod{\placeholder{}}')` then navigate into
//       the placeholder, and
//   (b) the template-token insertion `executeCommand(['insert', '\pmod{#?}',
//       { selectionMode: 'placeholder' }])` (verbatim what TexEd's palette runs).
//
// Assertions are on the observable contract (resulting latex), brace-tolerant:
// MathLive's serializer may drop braces around a single-token argument, so both
// `\pmod{z}` and `\pmod z` are accepted — what matters is that `z` is the
// argument of `\pmod`, not a leftover `\placeholder` and not a sibling sitting
// *after* `\pmod`.

// `z` is the \pmod argument: braced `\pmod{z}` OR space-delimited `\pmod z`.
// The `(?![A-Za-z])` boundary rejects "z is the first char of a longer sibling
// token that follows \pmod".
const Z_IS_PMOD_ARGUMENT = /\\pmod(?:\{z\}|\s+z)(?![A-Za-z])/;

test('arm (a): typing into the \\pmod placeholder loaded via setValue lands inside the body', async ({
  page,
}) => {
  await page.goto('/dist/playwright-test-page/');

  // Load a \pmod with an explicit placeholder body, then move into it.
  await page.locator('#mf-1').evaluate((mfe: MathfieldElement) => {
    mfe.value = '\\pmod{\\placeholder{}}';
    mfe.focus();
    // Navigate to the (first) placeholder — the canonical placeholder leap.
    mfe.executeCommand('moveToNextPlaceholder');
  });

  await page.locator('#mf-1').pressSequentially('z', { delay: 50 });

  const latex = await page
    .locator('#mf-1')
    .evaluate((mfe: MathfieldElement) => mfe.value);

  // `z` must be the argument of \pmod ...
  expect(latex).toMatch(Z_IS_PMOD_ARGUMENT);
  // ... the placeholder must have been filled, not left in place ...
  expect(latex).not.toContain('\\placeholder');
  // ... and the body must not be empty (which would put `z` outside).
  expect(latex).not.toMatch(/\\pmod\s*\{\}/);
});

test('arm (b): typing after executeCommand(insert \\pmod{#?}, selectionMode placeholder) lands inside the body', async ({
  page,
}) => {
  await page.goto('/dist/playwright-test-page/');

  // Verbatim the insertion flow TexEd's math palette runs.
  await page.locator('#mf-1').evaluate((mfe: MathfieldElement) => {
    mfe.focus();
    mfe.executeCommand([
      'insert',
      '\\pmod{#?}',
      { selectionMode: 'placeholder' },
    ]);
  });

  await page.locator('#mf-1').pressSequentially('z', { delay: 50 });

  const latex = await page
    .locator('#mf-1')
    .evaluate((mfe: MathfieldElement) => mfe.value);

  // `z` must land *inside* \pmod{…}, not after it (today this produces
  // `\pmod{\placeholder{}}z` or collapses the selection).
  expect(latex).toMatch(Z_IS_PMOD_ARGUMENT);
  expect(latex).not.toContain('\\placeholder');
  expect(latex).not.toMatch(/\\pmod\s*\{\}/);
});

// I-3 — render-parity guard.
//
// Modeling `\pmod` as a function means its static decoration (the leading
// `\quad`, the parentheses, and the `\operatorname{mod}` operator + its spacing)
// is drawn by the `render` callback rather than by macro expansion. A future
// refactor of that callback (e.g. one that drops the parse-once decoration, or
// renders only the editable body) could silently stop drawing the decoration
// while the *serialized* latex stays `\pmod{n}` — the latex-only assertions
// above would not catch that. This test pins the rendered output: a filled
// `\pmod{n}` must still show the parentheses and the "mod" operator text.
test('I-3: a filled \\pmod{n} still RENDERS the decoration (parens + "mod")', async ({
  page,
}) => {
  await page.goto('/dist/playwright-test-page/');

  await page.locator('#mf-1').evaluate((mfe: MathfieldElement) => {
    mfe.value = '\\pmod{n}';
  });

  // Read the rendered text out of the field's `.ML__latex` markup (piercing the
  // shadow DOM). The decoration renders "mod" as literal text and the fences as
  // "(" / ")"; the body renders "n". Whitespace is normalized because the
  // decoration injects spacing spans.
  const rendered = await page.locator('#mf-1').evaluate((mfe: MathfieldElement) => {
    const root = (mfe.shadowRoot ?? mfe) as ParentNode;
    const field = root.querySelector('.ML__latex');
    return (field?.textContent ?? '').replace(/\s+/g, '');
  });

  // The operator text must be present (decoration not dropped) ...
  expect(rendered).toContain('mod');
  // ... both parentheses must be drawn ...
  expect(rendered).toContain('(');
  expect(rendered).toContain(')');
  // ... and the editable body must still render.
  expect(rendered).toContain('n');
});

// I-2 — navigation guard.
//
// Arrow-keying past a `\pmod` (with a non-empty body) from the left should step
// the caret cleanly to the position *after* the whole `\pmod{…}` group rather
// than getting wedged in the inert decoration. We assert it by typing a sibling
// after navigating across: the sibling lands outside `\pmod{…}`, leaving the
// body untouched.
test('I-2: arrow-keying past a \\pmod steps over it cleanly', async ({
  page,
}) => {
  await page.goto('/dist/playwright-test-page/');

  await page.locator('#mf-1').evaluate((mfe: MathfieldElement) => {
    mfe.value = '\\pmod{n}';
    mfe.focus();
    mfe.executeCommand('moveToMathfieldStart');
  });

  // Walk the caret rightward across the entire \pmod group. A handful of
  // ArrowRight presses is enough to traverse the decoration + the one-token body
  // and exit to the right; extra presses past the end are no-ops.
  for (let i = 0; i < 6; i++) await page.locator('#mf-1').press('ArrowRight');

  // Now type a sibling; it must land *after* \pmod{n}, not inside the body.
  await page.locator('#mf-1').pressSequentially('x', { delay: 50 });

  const latex = await page
    .locator('#mf-1')
    .evaluate((mfe: MathfieldElement) => mfe.value);

  // Body unchanged (still `n`, not `nx`/`xn`) and `x` sits *outside* the group:
  // the expected serialization is `\pmod{n}x`. The brace-form `\pmod{n}` needs
  // no trailing boundary (the `}` already closes the body, so a following `x` is
  // unambiguously a sibling); the `(?![A-Za-z])` boundary applies only to the
  // brace-dropped `\pmod n` form, where `nx` would be ambiguous.
  expect(latex).toMatch(/\\pmod(?:\{n\}|\s+n(?![A-Za-z]))/);
  // `x` is a sibling after the group, not absorbed into the body.
  expect(latex).toMatch(/\\pmod(?:\{n\}|\s+n)x?/);
  expect(latex).toContain('x');
  expect(latex).not.toMatch(/\\pmod(?:\{nx\}|\{xn\}|\s+nx|\s+xn)/);
});
