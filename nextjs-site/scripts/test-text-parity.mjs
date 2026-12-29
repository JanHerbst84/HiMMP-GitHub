import assert from "node:assert/strict";
import { test } from "node:test";
import { fillGuideMarkers, readGuideVersion } from "./check-guide-version.mjs";
import { mainTextPair } from "./check-text-parity.mjs";
import { decodeEntities } from "./lib/html-entities.mjs";

const guide = readGuideVersion();
const source = `<main>
  <div class="listening-example" data-example="fixture">
    <h3>Compare the passages.</h3>
    <p class="listening-question">Listen to the drums. Where do the guitars enter?</p>
    <div class="listening-answer"><p>They enter after the fill. The bass enters with them.</p></div>
  </div>
  <p>{{guide-version-line}}</p><p>{{guide-citation}}</p>
</main>`;
const output = fillGuideMarkers(`<main id="main-content">
  <section class="listening-example" data-example="fixture">
    <h3>Compare the passages.</h3>
    <div class="listening-question"><p>Listen to the drums. Where do the guitars enter?</p></div>
    <div data-audio-interface=""><fieldset><button>Play</button></fieldset>
      <details><summary>Plain players</summary><div><div><audio></audio></div>First passage</div></details>
    </div>
    <details class="listening-answer"><summary data-audio-interface="">What we hear</summary>
      <p>They enter after the fill. The bass enters with them.</p>
    </details>
  </section>
  <p>{{guide-version-line}}</p><p>{{guide-citation}}</p>
</main>`, guide);

function compare(generated) {
  return mainTextPair(source, generated, "findings/example.html", guide);
}

test("compares filled citation markers and author text while excluding only marked interface", () => {
  const { legacyText, generatedText } = compare(output);
  assert.equal(generatedText, legacyText);
  assert.match(generatedText, /The bass enters with them\./);
  assert.doesNotMatch(generatedText, /Plain players|What we hear/);
});

for (const sentence of ["Compare the passages.", "Listen to the drums. ", "The bass enters with them."]) {
  test(`text parity detects the loss of "${sentence.trim()}"`, () => {
    const { legacyText, generatedText } = compare(output.replace(sentence, ""));
    assert.notEqual(generatedText, legacyText);
  });
}

test("similar attribute names do not exempt authored text", () => {
  const { legacyText, generatedText } = compare(output.replace(
    "<p>They enter after the fill.", '<div data-audio-interface-note="">New sentence.</div><p>They enter after the fill.'
  ));
  assert.notEqual(generatedText, legacyText);
});

test("decodes each reference once and collapses encoded spaces as a browser does", () => {
  assert.equal(decodeEntities("&#38;rarr; &#X27; &rarr; &unknown;"), "&rarr; ' → &unknown;");
  const { legacyText, generatedText } = mainTextPair(
    "<main><p>&nbsp;A&#32;&#32;B</p></main>", '<main id="main-content"><p>A B</p></main>', "findings/example.html", guide
  );
  assert.equal(generatedText, legacyText);
});
