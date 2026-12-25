// Two charts an app draws by hand on each platform today, as one `<Canvas>` each: a planned profile against a
// recording, and a profile coloured by how steep it is. The data is made up.
import { createMatchBundle } from 'match-jsx';
import { Canvas, Col, Row, Screen, Text } from 'match-jsx/components';

type Pt = [dist: number, ele: number];
const H = 132;
const hill = (d: number) => 320 + 260 * Math.sin(d * 0.9) ** 2 + 90 * Math.sin(d * 2.3) + 28 * d;
const planned: Pt[] = Array.from({ length: 121 }, (_, i) => [(i / 120) * 6.4, hill((i / 120) * 6.4)]);
const walked = (from: number, to: number): Pt[] =>
  planned.filter(([d]) => d >= from && d <= to).map(([d, e], i) => [d, e + 9 * Math.sin(i * 1.7) + 6]);

/** Distance runs along x in miles; y is already in points, with 5 kept free above and below. */
function scale(all: Pt[]) {
  const eles = all.map((p) => p[1]);
  const [min, max] = [Math.min(...eles), Math.max(...eles)];
  return { min, max, at: ([d, e]: Pt): [number, number] => [d, 5 + (1 - (e - min) / (max - min || 1)) * (H - 10)] };
}

function Compare({ until }: { until: number }) {
  // The recording stopped for a while at 2.1 miles: two lines, never one drawn over the gap.
  const pieces = [walked(0, Math.min(until, 2.1)), walked(2.6, until)].filter((p) => p.length > 1);
  const total = planned[planned.length - 1][0];
  const { min, max, at } = scale([...planned, ...pieces.flat()]);
  const last = pieces[pieces.length - 1].slice(-1)[0];
  return (
    <Canvas id="compare" viewBox={[total, H]} fit="stretch" h={H} animate={600} a11yLabel="Your climb against the planned route">
      <Canvas.Path points={[[0, H], ...planned.map(at), [total, H]]} close fill="ink@0.045" />
      <Canvas.Path points={planned.map(at)} stroke="ink@0.42" strokeWidth={1.5} dash={[4, 3]} />
      {pieces.map((p, i) => <Canvas.Path id={`walk${i}`} points={p.map(at)} stroke="green" strokeWidth={2.5} cap="round" join="round" drawIn />)}
      <Canvas.Circle id="now" cx={at(last)[0]} cy={at(last)[1]} r={4} fill="green" />
      <Canvas.At x={total} y={0} anchor="top-end" dx={-2} dy={1}><Text v={`${Math.round(max)} m`} size={9} fontWeight="semibold" mono tone="dim" /></Canvas.At>
      <Canvas.At x={total} y={H} anchor="bottom-end" dx={-2} dy={-1}><Text v={`${Math.round(min)} m`} size={9} fontWeight="semibold" mono tone="dim" /></Canvas.At>
    </Canvas>
  );
}

const STEEP = ['#5FAE6E', '#A9C35A', '#E8B64A', '#DD7B3C', '#B8432F'];

function Steepness() {
  const total = planned[planned.length - 1][0];
  const { at } = scale(planned);
  // One shape for each run of the same steepness, so neighbours share an edge and not a seam.
  const bucket = (i: number) => Math.min(4, Math.floor(Math.abs(planned[i][1] - planned[i - 1][1]) / 7));
  const runs: Array<{ b: number; pts: Pt[] }> = [];
  for (let i = 1; i < planned.length; i++) {
    const b = bucket(i);
    if (runs[runs.length - 1]?.b !== b) runs.push({ b, pts: [planned[i - 1]] });
    runs[runs.length - 1].pts.push(planned[i]);
  }
  const mark = at(planned[52]);
  return (
    <Canvas viewBox={[total, H]} fit="stretch" h={H} a11yLabel="How steep each part of the route is">
      <Canvas.Group clip={[0, 0, total, H]} clipRadius={8}>
        {runs.map(({ b, pts }) => <Canvas.Path points={[[pts[0][0], H], ...pts.map(at), [pts[pts.length - 1][0], H]]} close fill={STEEP[b]} />)}
        <Canvas.Path points={planned.map(at)} stroke="#FFFFFFA6" strokeWidth={1.5} />
      </Canvas.Group>
      <Canvas.Line x1={mark[0]} y1={0} x2={mark[0]} y2={H} stroke="ink@0.4" />
      <Canvas.Circle cx={mark[0]} cy={mark[1]} r={3.5} fill="ink" />
      <Canvas.At x={mark[0]} y={mark[1]} anchor="bottom" dy={-10}>
        <Row pad={4} padX={6} bg="#1B1F1C" radius={6}><Text v={`${Math.round(planned[52][1])} m`} size={12} fontWeight="bold" color="#FFFFFF" /></Row>
      </Canvas.At>
    </Canvas>
  );
}

/** The recorded state's gradient fill, and shapes the charts above don't use. */
function Shapes() {
  const { at } = scale(planned);
  const total = planned[planned.length - 1][0];
  return (
    <Row gap={12}>
      <Canvas weight={1} viewBox={[total, H]} fit="stretch" h={90} a11yHidden>
        <Canvas.Path points={[[0, H], ...planned.map(at), [total, H]]} close fill={{ linear: [0, 0, 0, H], stops: [[0, 'green@0.42'], [1, 'green@0.05']] }} />
        <Canvas.Path points={planned.map(at)} stroke="green" strokeWidth={2.5} cap="round" join="round" />
      </Canvas>
      <Canvas w={90} viewBox={[100, 100]} a11yHidden>
        <Canvas.Circle cx={50} cy={50} r={42} stroke="ink@0.12" strokeWidth={10} />
        <Canvas.Arc cx={50} cy={50} r={42} sweep={250} stroke={{ linear: [0, 0, 100, 100], stops: [[0, '#F0A83C'], [1, '#C8412E']] }} strokeWidth={10} cap="round" />
        <Canvas.Group rotate={45} origin={[50, 50]}><Canvas.Rect x={38} y={38} w={24} h={24} radius={5} fill={{ light: '#1B1F1C', dark: '#F4F1EA' }} /></Canvas.Group>
      </Canvas>
    </Row>
  );
}

const Swatch = ({ color, name }: { color: string; name: string }) => (
  <Row gap={6} valign="center">
    <Canvas w={13} h={2} viewBox={[13, 2]} a11yHidden><Canvas.Rect w={13} h={2} fill={color} /></Canvas>
    <Text v={name} size={12} fontWeight="semibold" tone="dim" />
  </Row>
);

function Elevation({ until = 4.1 }: { until?: number }) {
  return (
    <Screen>
      <Col gap={8} pad={16}>
        <Row gap={14}><Swatch color="ink@0.42" name="Route" /><Swatch color="green" name="Activity" /></Row>
        <Compare until={until} />
        <Row justify="between"><Text v="0 mi" size={12} mono tone="dim" /><Text v="6.4 mi" size={12} mono tone="dim" /></Row>
        <Steepness />
        <Shapes />
      </Col>
    </Screen>
  );
}

export default createMatchBundle<{ until?: number }>({ id: 'elevation', version: '1', render: ({ facts }) => <Elevation until={facts.until} /> });
