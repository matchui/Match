// A podcast player drawn by a bundle: the time in a component of its own, so only it draws twice a second.
import { createMatchBundle, lit, useAction, useState } from 'match-jsx';
import { Button, Screen, Text } from 'match-jsx/components';
import { audio, canAudio, clock, useAudio } from 'match-jsx/audio';

const EPISODES = [
  { id: 'ep-1', url: 'https://media.example/1.mp3', title: 'Market day', artist: 'Read Thai', duration: 600 },
  { id: 'ep-2', url: 'app:downloads/2.mp3', title: 'The ferry', artist: 'Read Thai' },
];

function Time() {
  const a = useAudio();
  return <Text id="time" v={`${clock(a.position)} / ${clock(a.duration)}${a.sleep === null ? '' : ` sleep ${clock(a.sleep)}`}`} />;
}

function Controls({ start }: { start: () => void }) {
  const a = useAudio({ every: null });
  useAction('play', () => (a.phase === 'idle' ? start() : audio.toggle()));
  useAction('back', () => audio.skip(-15));
  useAction('forward', () => audio.skip(30));
  useAction('next', () => audio.next());
  useAction('fast', () => audio.rate(1.5));
  useAction('sleep', () => audio.sleep(1));
  useAction('stop', () => audio.stop());
  return (
    <>
      <Text id="title" v={a.item?.title ?? 'Nothing playing'} />
      <Text id="phase" v={a.phase} />
      <Button action="play">{lit(a.playing ? 'Pause' : 'Play')}</Button>
      <Button action="back">{lit('15')}</Button>
      <Button action="forward">{lit('30')}</Button>
      <Button action="next">{lit('Next')}</Button>
      <Button action="fast">{lit('1.5×')}</Button>
      <Button action="sleep">{lit('Sleep')}</Button>
      <Button action="stop">{lit('Stop')}</Button>
    </>
  );
}

export default createMatchBundle({
  id: 'player',
  version: '1.0.0',
  render() {
    const [refused, setRefused] = useState(false);
    if (!canAudio()) return <Screen><Text id="old" v="Update the app to listen" /></Screen>;
    const start = () => { audio.play(EPISODES, { from: 30 }).catch(() => setRefused(true)); };
    return (
      <Screen>
        <Time />
        <Controls start={start} />
        {refused ? <Text id="refused" v="Could not play it" /> : null}
      </Screen>
    );
  },
});
