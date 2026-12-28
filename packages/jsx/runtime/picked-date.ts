// What `<DatePicker>` takes and gives. The phones' control speaks in moments (`2026-06-21T05:00:00Z`). A screen
// may also write the person's own calendar and clock, `2026-06-21`, `18:30` or `2026-06-21T18:30`, and then
// gets its answer in the same form: cutting the date out of a moment gives the day before, east of London.
const PLAIN = /^(?:(\d{4})-(\d{2})-(\d{2}))?(?:(?:^|T)(\d{2}):(\d{2}))?$/;
const two = (n: number) => String(n).padStart(2, '0');

export function pickedDate(value: string): { v: string; back: (moment: string) => string } {
  const m = value ? PLAIN.exec(value) : null;
  if (!m) return { v: value, back: (moment) => moment };
  const now = new Date();
  const at = new Date(
    m[1] ? +m[1] : now.getFullYear(), m[1] ? +m[2] - 1 : now.getMonth(), m[1] ? +m[3] : now.getDate(),
    m[4] ? +m[4] : 12, m[4] ? +m[5] : 0,
  );
  return {
    v: at.toISOString().replace(/\.\d+Z$/, 'Z'),
    back: (moment) => {
      const d = new Date(moment);
      if (Number.isNaN(d.getTime())) return moment;
      const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
      const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
      return m[1] && m[4] ? `${day}T${time}` : m[1] ? day : time;
    },
  };
}
