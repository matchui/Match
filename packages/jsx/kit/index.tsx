// Composable Match JSX extension kit. These components use only core primitives
// and hooks; they add no wire fields or renderer behavior.

import { useTimeout, type Child } from '../runtime/index';
import { Box, Button, Chart, HScroll, Icon, Image, List, Row, Stack, Text } from '../runtime/components';
import type { Surface } from '../runtime/types';

export const kitColors = {
  ink: '#FFFFFF',
  muted: '#8A938E',
  surface: '#141715',
  active: '#242725',
  border: '#272B28',
  accent: '#9FE870',
};

export function TabBar(props: {
  items: { id: string; label?: string; icon: string }[];
  active: string;
  onSelect: (id: string) => void;
  variant?: 'stacked' | 'pill' | 'icon';
  surface?: Surface;
  bg?: string;
  activeBg?: string;
  color?: string;
  activeColor?: string;
  border?: string;
  trailing?: { icon: string; onTap: () => void; bg?: string; color?: string };
}) {
  const variant = props.variant ?? 'stacked';
  const bg = props.bg ?? kitColors.surface;
  const activeBg = props.activeBg ?? kitColors.active;
  const color = props.color ?? kitColors.muted;
  const activeColor = props.activeColor ?? kitColors.ink;
  if (variant === 'stacked') {
    return (
      <Row bg={bg} border={props.border ?? kitColors.border} radius={999} pad={4} fill surface={props.surface}>
        {props.items.map((t) => {
          const on = props.active === t.id;
          return (
            <Button key={t.id} style="plain" flex={1} bg={on ? activeBg : 'transparent'} radius={999} padY={7} padX={4} onTap={() => props.onSelect(t.id)}>
              <Stack gap={3} align="center">
                <Icon icon={t.icon} size={19} color={on ? activeColor : color} />
                {t.label ? <Text v={t.label} size={11} fontWeight="medium" color={on ? activeColor : color} /> : null}
              </Stack>
            </Button>
          );
        })}
      </Row>
    );
  }
  const showLabels = variant === 'pill';
  return (
    <Row padX={14} padY={6} gap={8} fill>
      <Row flex={1} h={58} radius={999} bg={bg} border={props.border} surface={props.surface} padX={6} justify="around" valign="center">
        {props.items.map((t) => {
          const on = props.active === t.id;
          return (
            <Row key={t.id} gap={6} padX={on ? 13 : 10} h={44} radius={999} bg={on ? activeBg : 'transparent'} valign="center" onTap={() => props.onSelect(t.id)}>
              <Icon icon={t.icon} size={16} color={on ? activeColor : color} weight={on ? 'semibold' : 'regular'} />
              {on && showLabels && t.label ? <Text v={t.label} size={11.5} fontWeight="semibold" color={activeColor} /> : null}
            </Row>
          );
        })}
      </Row>
      {props.trailing ? (
        <Stack dir="z" align="center" w={58} h={58} radius={999} bg={props.trailing.bg ?? activeBg} onTap={props.trailing.onTap}>
          <Icon icon={props.trailing.icon} size={21} color={props.trailing.color ?? activeColor} weight="regular" />
        </Stack>
      ) : null}
    </Row>
  );
}

export function Segmented(props: {
  items: { id: string; label: string }[];
  active: string;
  onSelect: (id: string) => void;
  bg?: string;
  activeBg?: string;
  color?: string;
  activeColor?: string;
  size?: number;
}) {
  return (
    <Row bg={props.bg ?? kitColors.surface} radius={999} pad={3} fill>
      {props.items.map((item) => {
        const on = props.active === item.id;
        return (
          <Button key={item.id} style="plain" flex={1} bg={on ? (props.activeBg ?? kitColors.ink) : 'transparent'} radius={999} padY={7} onTap={() => props.onSelect(item.id)}>
            <Text v={item.label} size={props.size ?? 13} fontWeight="semibold" color={on ? (props.activeColor ?? '#111714') : (props.color ?? kitColors.muted)} align="center" />
          </Button>
        );
      })}
    </Row>
  );
}

export function Heatmap(props: {
  values: number[];
  cols: number;
  levels?: number;
  colors?: string[];
  max?: number;
  gap?: number;
  radius?: number;
  selectedIndex?: number | null;
  selectedBorder?: string;
  onCellTap?: (i: number) => void;
}) {
  const levels = props.levels ?? 5;
  const colors = props.colors ?? ['#242725', '#31533B', '#4C8A4C', '#82C95B', '#9FE870'];
  const max = props.max ?? Math.max(1, ...props.values);
  return (
    <List cols={[props.cols]} gap={props.gap ?? 3}>
      {props.values.map((v, i) => {
        const level = v <= 0 ? 0 : Math.min(levels - 1, Math.ceil((v / max) * (levels - 1)));
        return (
          <Stack
            key={String(i)}
            aspect={1}
            radius={props.radius ?? 3}
            bg={colors[level] ?? colors[colors.length - 1]}
            border={props.selectedIndex === i ? (props.selectedBorder ?? '#FFFFFFAA') : undefined}
            borderWidth={props.selectedIndex === i ? 1 : 0}
            fill
            onTap={props.onCellTap ? () => props.onCellTap!(i) : undefined}
          />
        );
      })}
    </List>
  );
}

export function Carousel(props: {
  children: Child[];
  index: number;
  onIndex: (i: number) => void;
  peek?: number;
  gap?: number;
  snap?: 'center' | 'start';
}) {
  return (
    <HScroll snap={props.snap ?? 'center'} peek={props.peek ?? 24} itemSize="page" index={props.index} onIndex={props.onIndex} gap={props.gap ?? 12}>
      {props.children}
    </HScroll>
  );
}

export function Sparkline(props: {
  id?: string;
  points: number[];
  h?: number;
  strokeWidth?: number;
  color?: string;
  dot?: boolean;
  domain?: [number, number] | 'padded';
  area?: boolean;
}) {
  return (
    <Chart
      id={props.id}
      kind="line"
      points={props.points}
      h={props.h ?? 32}
      strokeWidth={props.strokeWidth ?? 1.6}
      color={props.color}
      dot={props.dot ?? true}
      axis="none"
      domain={props.domain ?? 'padded'}
      area={props.area}
    />
  );
}

export function Toast(props: {
  message: string;
  icon?: string;
  ms?: number;
  onDone: () => void;
  surface?: Surface;
}) {
  useTimeout(props.ms ?? 2200, props.onDone);
  return (
    <Box align="center" fill>
      <Row fill={false} radius={999} padX={16} padY={10} gap={7} surface={props.surface ?? 'glass-dark'} valign="center">
        {props.icon ? <Icon icon={props.icon} size={14} color={kitColors.ink} /> : null}
        <Text v={props.message} size={13} fontWeight="semibold" color={kitColors.ink} />
      </Row>
    </Box>
  );
}

export function Stepper(props: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  color?: string;
  bg?: string;
}) {
  const step = props.step ?? 1;
  const min = props.min ?? -Infinity;
  const max = props.max ?? Infinity;
  const color = props.color ?? kitColors.ink;
  const set = (v: number) => props.onChange(Math.min(max, Math.max(min, v)));
  return (
    <Row gap={4} radius={999} pad={4} bg={props.bg ?? kitColors.surface} valign="center" fill={false}>
      <Button style="plain" w={34} h={34} radius={999} off={props.value - step < min} onTap={() => set(props.value - step)}>
        <Icon icon="minus" size={14} color={color} />
      </Button>
      <Text v={props.format ? props.format(props.value) : String(props.value)} size={14} fontWeight="semibold" color={color} mono />
      <Button style="plain" w={34} h={34} radius={999} off={props.value + step > max} onTap={() => set(props.value + step)}>
        <Icon icon="plus" size={14} color={color} />
      </Button>
    </Row>
  );
}

export function IconButton(props: {
  icon: string;
  onTap: () => void;
  size?: number;
  surface?: Surface;
  bg?: string;
  color?: string;
  iconSize?: number;
}) {
  const size = props.size ?? 40;
  return (
    <Stack dir="z" align="center" w={size} h={size} radius={999} surface={props.surface} bg={props.bg ?? kitColors.active} onTap={props.onTap}>
      <Icon icon={props.icon} size={props.iconSize ?? 15} color={props.color ?? kitColors.ink} weight="semibold" />
    </Stack>
  );
}

export function SectionHead(props: { title: string; action?: string; onTap?: () => void; color?: string; actionColor?: string }) {
  const ink = props.color ?? kitColors.ink;
  return (
    <Row justify="between" valign="center" fill>
      <Text v={props.title} size={21} fontWeight="heavy" color={ink} />
      {props.action ? (
        <Row gap={2} valign="center" onTap={props.onTap}>
          <Text v={props.action} size={13} fontWeight="semibold" color={props.actionColor ?? ink} />
          <Icon icon="chevron.right" size={11} color={props.actionColor ?? ink} weight="semibold" />
        </Row>
      ) : null}
    </Row>
  );
}
