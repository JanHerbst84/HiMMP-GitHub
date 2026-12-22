/**
 * Home page body sections (everything after the hero) —
 * auto-generated from `index.html`'s `<main>` via
 * `scripts/port-home.mjs`. The hero itself is rendered by the
 * dedicated `<HomeHero>` component so it can own its own JSX
 * markup (per `docs/nextjs-phase-2-design-refresh-future.md`
 * § D-2 "proper"). All class names and inline styles are
 * preserved; the JSON-LD `SpeakableSpecification` selectors
 * `.hero-title` / `.hero-text` (referenced by the legacy
 * index.html JSON-LD) live on HomeHero, not here.
 *
 * Mechanical swaps applied: `class=` -> `className=`,
 * `<br>`/`<hr>`/`<input>`/`<img>`/`<source>` -> JSX void
 * self-close, `srcset=` -> `srcSet=`, `frameborder=` ->
 * `frameBorder=`, `allowfullscreen` -> `allowFullScreen`,
 * inline `style="kebab: val"` -> JSX style object literal.
 */
export function HomeMain() {
  return (
    <>
<section className="content-section content-section--archive" style={{ padding: "50px 0" }}>
            <div className="container">
                <h2 style={{ textAlign: "center", fontSize: "2rem", marginBottom: "40px", fontWeight: "bold", letterSpacing: "1px" }}>Project archive &amp; key outputs</h2>
                <div className="section-grid output-grid">
                    
                    <div className="output-card" style={{ padding: "30px", borderRadius: "8px", textAlign: "center" }}>
                        <h3 style={{ marginTop: "0" }}>The complete dataset</h3>
                        <p>Access the full multitrack of 'In Solitude', all producer mixes, stems, and video interviews.</p>
                        <a href="https://huddersfield.app.box.com/s/8gren2ma4kesvf5vwip2axzz1v8sawur" target="_blank" rel="noopener noreferrer" className="read-more" style={{ fontSize: "1.1em" }}>Access data &rarr;</a>
                    </div>
                    
                    <div className="output-card" style={{ padding: "30px", borderRadius: "8px", textAlign: "center" }}>
                        <h3 style={{ marginTop: "0" }}>Project publications</h3>
                        <p>Explore academic articles, book chapters, and other scholarly resources from the project.</p>
                        <a href="publications.html" className="read-more" style={{ fontSize: "1.1em" }}>View publications &rarr;</a>
                    </div>
                    
                    <div className="output-card" style={{ padding: "30px", borderRadius: "8px", textAlign: "center" }}>
                        <h3 style={{ marginTop: "0" }}>Producer videos &amp; mixes</h3>
                        <p>Watch in-depth interviews and compare the final audio mixes from our producers.</p>
                        <a href="videos.html" className="read-more" style={{ fontSize: "1.1em" }}>Watch &amp; listen &rarr;</a>
                    </div>

                    <div className="output-card" style={{ padding: "30px", borderRadius: "8px", textAlign: "center" }}>
                        <h3 style={{ marginTop: "0" }}>Key Findings: A Practical Guide</h3>
                        <p><em>Heaviness in Metal Music Production: A Practical Guide</em> is an interactive HTML eBook that breaks down our research with practical examples and audio.</p>
                        <a href="findings.html" className="read-more" style={{ fontSize: "1.1em" }}>Read the practical guide &rarr;</a>
                    </div>

                </div>
            </div>
        </section>

        <section className="video-feature">
            <div className="container">
                <div className="video-container">
                    <iframe loading="lazy" data-lazy-youtube-src="https://www.youtube-nocookie.com/embed/OU1PoktmPmc" title="HiMMP - In Solitude" frameBorder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen></iframe>
                </div>
            </div>
        </section>

        <section className="content-section">
            <div className="container">
                <div className="project-completed-card" style={{ margin: "40px auto", textAlign: "center" }}>
                    <h3 style={{ marginTop: "0", fontSize: "1.5em" }}>Project completed</h3>
                    <p style={{ fontSize: "1.2em", marginBottom: "0" }}>
                        The HiMMP research project has now concluded. Several outputs are still forthcoming and will be made available on this website as they are finalised. This website will be regularly updated and remain online as a resource for metal music (production) scholars, producers, artists, and anybody else who may be interested in the topic of heaviness in metal music production.
                    </p>
                    <dl className="project-stats" aria-label="Project at a glance">
                        <div className="project-stats__item"><dt className="project-stats__value">4</dt><dd className="project-stats__label">years</dd></div>
                        <div className="project-stats__item"><dt className="project-stats__value">8</dt><dd className="project-stats__label">producers</dd></div>
                        <div className="project-stats__item"><dt className="project-stats__value">14</dt><dd className="project-stats__label">chapters</dd></div>
                        <div className="project-stats__item"><dt className="project-stats__value">2</dt><dd className="project-stats__label">volumes</dd></div>
                    </dl>
                </div>
            </div>
        </section>

        <section className="content-section about-section">
            <div className="container">
                <div className="section-grid">
                    <div className="section-content">
                        <h3>About HiMMP</h3>
                        <p>
                            Ever since Black Sabbath released their self-titled debut album in
                            1970, metal music has been on a quest for greater heaviness. This
                            pursuit has led to increasingly extreme performances and
                            specialised recording techniques. But it is not just about pushing the
                            limits of human performance; advancements in music production, such as layering guitar
                            sounds, enhancing drums, and digital editing, have played a
                            crucial role in creating hyperreal performances and powerful,
                            'heavy' sounds. Our aim was to gain a better understanding of what
                            defines 'heaviness', exploring how it is captured and conveyed in the{" "}
                            <a href="approach.html">production process</a>.
                        </p>
                        <a href="about.html" className="read-more read-more--ghost">Learn about HiMMP &rarr;</a>
                    </div>
                    <div className="section-content">
                        <h3>Our approach</h3>
                        <p>
                            Heaviness in metal music results from a complex interplay of genre,
                            composition, performance, and mixing techniques. We explored this
                            intricate relationship to understand how these elements shape the{" "}
                            <a href="team.html">producer's</a> personal style, aesthetic vision, and adherence to
                            genre conventions. By collaborating with eight <a href="team.html">producers</a>
                            {" "}on a single song, 'In Solitude', we studied the diverse <a href="approach.html">approaches</a> to
                            mixing the track and creating heaviness.
                        </p>
                        <a href="approach.html" className="read-more read-more--ghost">Explore the approach &rarr;</a>
                    </div>
                </div>
            </div>
        </section>

        <section className="content-section findings-promo-banner" style={{ background: "linear-gradient(135deg, #5DC69F 0%, #4BA87E 100%)", padding: "40px 0" }}>
            <div className="container" style={{ textAlign: "center" }}>
                <h2>The practical guide</h2>
                <p style={{ fontSize: "1.2em", maxWidth: "700px", margin: "0 auto 20px" }}>
                    Want a practical, accessible companion to the academic books? The practical guide translates the research into actionable insights with embedded audio examples.
                </p>
                <a href="findings.html" className="read-more findings-promo-banner__cta" style={{ padding: "12px 30px", fontSize: "1.1em" }}>Explore the practical guide &rarr;</a>
            </div>
        </section>

        <section className="content-section books-section" style={{ paddingTop: "0" }}>
            <div className="container">
                <h3 style={{ textAlign: "center", marginBottom: "40px" }}>Books</h3>
                <div className="section-grid" style={{ gridTemplateColumns: "1fr 1fr", gap: "40px", alignItems: "start" }}>
                    <div className="book-item" style={{ textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center" }}>
                        <picture>
                            <source srcSet="assets/images/cover/himmp1.webp" type="image/webp" />
                            <img src="assets/images/cover/himmp1.jpg" alt="Heaviness in Metal Music Production, Volume 1" style={{ width: "100%", maxWidth: "300px", border: "1px solid #ddd", marginBottom: "15px" }} loading="lazy" />
                        </picture>
                        <h4 style={{ marginBottom: "5px" }}>Volume 1: How and Why It Works</h4>
                        <a href="https://doi.org/10.4324/9781003325727" target="_blank" rel="noopener noreferrer" className="read-more" style={{ fontSize: "1em", marginTop: "10px" }}>Open access &rarr;</a>
                    </div>
                    <div className="book-item" style={{ textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center" }}>
                        <img src="assets/images/cover/himmp2.jpg" alt="Heaviness in Metal Music Production, Volume 2" style={{ width: "100%", maxWidth: "300px", border: "1px solid #ddd", marginBottom: "15px" }} loading="lazy" />
                        <h4 style={{ marginBottom: "5px" }}>Volume 2: Learn from the Masters</h4>
                        <a href="https://doi.org/10.4324/9781003564089" target="_blank" rel="noopener noreferrer" className="read-more" style={{ fontSize: "1em", marginTop: "10px" }}>Open access &rarr;</a>
                    </div>
                </div>
                <div style={{ textAlign: "center", marginTop: "40px" }}>
                    <a href="publications.html" className="read-more" style={{ fontSize: "1.2em" }}>View all publications &rarr;</a>
                </div>
            </div>
        </section>

        <section className="content-section team-section">
            <div className="container">
                <div className="section-grid">
                    <div className="section-content">
                        <h3>Access the dataset</h3>
                        <p>
                            The dataset comprises the raw multitrack recording for own
                            mixing experiments, the mixes and mixing stems of the producers, the
                            video interviews, and many other things.
                        </p>
                        <a href="https://huddersfield.app.box.com/s/8gren2ma4kesvf5vwip2axzz1v8sawur" target="_blank" rel="noopener noreferrer" className="read-more read-more--ghost">Access the dataset &rarr;</a>
                    </div>
                    <div className="section-content">
                        <h3>The researchers</h3>
                        <p>
                            Our <a href="team.html">research team</a> comprises two experts in popular music and
                            music technology, both with extensive experience in
                            performing, producing, and studying music and audio
                            engineering. They are joined by an international advisory board of
                            music and music production specialists from Australia to
                            Germany. More importantly, the project relied on the collaboration
                            of eight <a href="team.html">producers</a>, whose
                            involvement is key to broadening our understanding of 'heaviness'.
                        </p>
                        <a href="team.html" className="read-more read-more--ghost">Meet the researchers &rarr;</a>
                    </div>
                </div>
            </div>
        </section>
    </>
  );
}
