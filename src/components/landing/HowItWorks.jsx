// How the pieces connect, in three steps.

const STEPS = [
  {
    title: 'Connect your rides',
    body: 'Link Strava, Garmin or Wahoo and new sessions come in on their own. Pull in your past rides from Strava or Wahoo, or upload FIT files, and tribos learns what your fitness actually is.',
  },
  {
    title: 'Set a goal',
    body: 'Pick from hundreds of 2027 gravel races and road runs, add your own, or just get fitter. Choose a plan, or ask the coach to build the next few weeks around your life.',
  },
  {
    title: 'Ride today’s session',
    body: 'Each day tribos shows the workout, and you can build a route shaped for it. Ride it and it syncs. If it went differently, tribos offers ways to adjust the week.',
  },
];

export default function HowItWorks() {
  return (
    <section className="lp-wrap">
      <div className="lp-steps">
        <h2 className="lp-h2">How it fits together.</h2>
        <ol className="lp-step-list">
          {STEPS.map((s, i) => (
            <li key={s.title} className="lp-step">
              <span className="lp-step-num">{String(i + 1).padStart(2, '0')}</span>
              <h3 className="lp-h3">{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
