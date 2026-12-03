import { caseList } from '../../cases';
import { TUTORIAL_CASE } from '../../game/flow';
import { useGame } from '../../game/store';
import { Board } from '../../scene/Board';
import '../theme.css';
import { typicalLength } from './briefingText';
import { useScreenHeading } from './heading';

const TEXT_SPACE = 680;

/** Every case with a card, in order: its title, a teaser, how long most runs take, and Start to open its briefing. */
export function CaseSelect() {
  const heading = useScreenHeading();
  const { brief, showTitle } = useGame.getState();

  return (
    <div className="play screen screen-select">
      <Board backdrop insetLeft={TEXT_SPACE} />
      <div className="screen-shade" aria-hidden="true" />
      <main className="title-panel select-panel" aria-labelledby="select-h">
        <p className="eyebrow">Downtown</p>
        <h1 id="select-h" ref={heading} tabIndex={-1} className="brief-title">
          Choose a case
        </h1>
        <p className="brief-text">Each case retells a real outage, with an invented city and invented numbers.</p>
        <ul className="cases" aria-label="Cases">
          {caseList.map((c, i) => {
            const card = c.card!;
            const titleId = `case-${c.id}-title`;
            return (
              <li key={c.id} className="case-card">
                <span className="how-n" aria-hidden="true">
                  {i + 1}
                </span>
                <div className="case-card-body">
                  <h2 id={titleId} className="case-card-title">
                    {c.title}
                  </h2>
                  <p className="case-card-teaser">{card.teaser}</p>
                  <p className="case-card-length">{typicalLength(card).replace(/^m/, 'M')}</p>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  aria-label={`Start ${c.title}`}
                  onClick={() => brief(c.id)}
                >
                  Start
                </button>
              </li>
            );
          })}
        </ul>
        <div className="title-buttons select-links">
          <button type="button" className="btn btn-quiet" onClick={() => brief(TUTORIAL_CASE)}>
            Play the tutorial
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => showTitle()}>
            Back
          </button>
        </div>
      </main>
    </div>
  );
}
