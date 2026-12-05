import { Link } from 'react-router-dom';

// "What's in tribos": one cell per part of the product, flat on rules.
// Copy only claims what ships today; check the code before adding a cell.

const FEATURES = [
  {
    title: 'Routes',
    body: 'Describe the ride or draw it: road, gravel, quiet lanes or a run. Send it to your Garmin or Wahoo, or export GPX, TCX or FIT for any head unit.',
    link: { to: '/ride/new', label: 'Build one now' },
  },
  {
    title: 'Calendar',
    body: 'Pick a cycling or running plan and it fills your calendar. Races and your own sessions sit alongside it, and you can move anything.',
  },
  {
    title: 'Coach',
    body: 'Ask it anything. It reads your real rides and runs, answers with charts and ride maps, and moves sessions when your week changes, with a note on the calendar saying why.',
  },
  {
    title: 'Sync',
    body: 'Connect Strava, Garmin or Wahoo once. New rides and runs land on their own, with power, heart rate and the route.',
  },
  {
    title: 'Progress',
    body: 'Fitness, fatigue and form from the stress of each ride, plus power curves and the rides that moved them.',
    link: { to: '/learn/metrics', label: 'How the numbers work' },
  },
  {
    title: 'Garage',
    body: 'Your bikes, their parts and your running shoes, with wear tracked from the miles you actually cover. See what’s wearing out.',
  },
];

export default function FeatureGrid() {
  return (
    <section id="features" className="lp-wrap">
      <div className="lp-features">
        <h2 className="lp-h2">What&rsquo;s in tribos.</h2>
        <div className="lp-feature-grid">
          {FEATURES.map((f) => (
            <div key={f.title} className="lp-feature">
              <h3 className="lp-h3">{f.title}</h3>
              <p>{f.body}</p>
              {f.link && (
                <Link to={f.link.to} className="lp-feature-link">
                  {f.link.label} &rarr;
                </Link>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
