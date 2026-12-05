// What the route builder does that the big apps don't. Every cell is a
// shipped feature of Route Builder 2: roadInspection.ts, routeLimitGate.ts,
// windPlanner.ts and stagePlanner.ts. Check the code before adding a cell.

const EDGES = [
  {
    title: 'Why this road',
    body: 'Tap any stretch to see its road class, speed limit, lanes and bike space, and why the route uses it. Something off? Correct it, and once three riders agree, everyone gets the fix.',
  },
  {
    title: 'AI that keeps to your limits',
    body: 'Ask for a distance, a climbing cap or a share of gravel. Each AI route is measured against what you asked before you see it. If none pass, it tells you what missed.',
  },
  {
    title: 'Ride with the wind',
    body: 'The best start time from the forecast and, on a loop, which way round to ride so the tailwind brings you home.',
  },
  {
    title: 'Multi-day trips',
    body: 'Split a route into days by effort, distance or climbing, then find lodging, camping and groceries near each stop.',
  },
];

export default function RouteEdge() {
  return (
    <section id="routes" className="lp-wrap">
      <div className="lp-features">
        <h2 className="lp-h2">Routes that explain themselves.</h2>
        <div className="lp-feature-grid lp-feature-grid--two">
          {EDGES.map((e) => (
            <div key={e.title} className="lp-feature">
              <h3 className="lp-h3">{e.title}</h3>
              <p>{e.body}</p>
            </div>
          ))}
        </div>
        <p className="lp-free-core">
          Free, and staying free: the route planner, comfort routing, GPX, TCX and FIT export, and
          sending routes to your Garmin or Wahoo.
        </p>
      </div>
    </section>
  );
}
