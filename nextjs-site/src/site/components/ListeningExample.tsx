import type { ReactNode } from "react";
import { readListeningManifest } from "@/src/site/audio/guide-audio-data";
import { listeningPlayerData } from "@/src/site/audio/listening-data";
import { ListeningControls } from "@/src/site/audio/ListeningControls";

type ListeningExampleProps = {
  example: string;
  question: ReactNode;
  answer: ReactNode;
  children: ReactNode;
};

export function ListeningExample({ example, question, answer, children }: ListeningExampleProps) {
  const manifest = readListeningManifest();
  const entry = manifest?.examples[example];

  return (
    <section className="listening-example" data-example={example}>
      {children}
      <div className="listening-question">{question}</div>
      <div data-audio-interface="">
        {entry && manifest ? (
          <ListeningControls data={listeningPlayerData(entry, manifest.padSeconds)} />
        ) : (
          <p>The audio for this example is unavailable.</p>
        )}
      </div>
      <details className="listening-answer">
        <summary data-audio-interface="">What we hear</summary>
        {answer}
      </details>
    </section>
  );
}
