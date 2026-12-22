import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { auditScreenUX, auditWidgetUX } from '../../dev/ux-audit.mjs';

const testDir = path.dirname(new URL(import.meta.url).pathname);
const runtimeDir = path.resolve(testDir, '../runtime');

function loadEsbuild() {
  const candidates = [
    path.resolve(testDir, '../../../node_modules/esbuild'),
    '/Users/qqs/Documents/GitHub/readThai/.match-tools/node_modules/esbuild',
    '/Users/qqs/Documents/GitHub/onlyTrails/web/node_modules/esbuild',
  ];
  const req = createRequire(import.meta.url);
  for (const c of candidates) {
    if (fs.existsSync(c)) return req(c);
  }
  return req('esbuild');
}

const esbuild = loadEsbuild();

async function bundleWidget(source) {
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'match-widget-')), 'widget.mjs');
  await esbuild.build({
    stdin: { contents: source, loader: 'tsx', sourcefile: 'widget.tsx' },
    bundle: true,
    format: 'esm',
    target: ['es2019'],
    jsx: 'automatic',
    jsxImportSource: 'match-jsx',
    outfile,
    plugins: [{
      name: 'match-jsx-alias',
      setup(build) {
        build.onResolve({ filter: /^match-jsx$/ }, () => ({ path: path.join(runtimeDir, 'index.ts') }));
        build.onResolve({ filter: /^match-jsx\/components$/ }, () => ({ path: path.join(runtimeDir, 'components.ts') }));
        build.onResolve({ filter: /^match-jsx\/jsx-runtime$/ }, () => ({ path: path.join(runtimeDir, 'jsx-runtime.ts') }));
      },
    }],
  });
  return import(`file://${outfile}`);
}

test('defineMatchWidget compiles <Widget>, families, useWidgetFamily, and node deep links', async () => {
  const mod = await bundleWidget(`
    import { defineMatchWidget, lit, useWidgetFamily } from 'match-jsx';
    import { Widget, Stack, Row, Text, Button, Chart, Spacer } from 'match-jsx/components';

    function FamilyBadge() {
      const fam = useWidgetFamily();
      return <Text style="eyebrow" tone="amber">{lit(fam ?? 'unknown')}</Text>;
    }

    export const todayWidget = defineMatchWidget({
      id: 'today_widget',
      version: '1.0.0',
      families: ['small', 'medium', 'large'],
      render: ({ family, facts }) => (
        <Widget
          url="fang://today"
          bg={['#14161F', '#1F2333']}
          accent="#F59E0B"
          scheme="dark"
          refreshMinutes={30}
          pad={14}
        >
          <Stack gap={6}>
            <Row justify="between">
              <FamilyBadge />
              <Text style="badge" tone="green">{lit((facts.streak ?? 0) + 'd')}</Text>
            </Row>
            <Text style="title" maxLines={2}>{lit(facts.title ?? 'Ready to listen')}</Text>
            <Chart kind="bar" value={facts.progress ?? 0.45} color="#F59E0B" />
            {family !== 'small' && (
              <Row gap={8} url="fang://episode/42">
                <Spacer />
                <Button style="chip" label={lit('Continue')} href="fang://play/42" />
              </Row>
            )}
          </Stack>
        </Widget>
      ),
    });
  `);

  assert.equal(mod.todayWidget.kind, 'widget');
  assert.deepEqual(mod.todayWidget.families, ['small', 'medium', 'large']);

  const smallJson = mod.todayWidget.renderWidget('small', JSON.stringify({ streak: 7, title: 'Morning News', progress: 0.6 }));
  const small = JSON.parse(smallJson);

  assert.equal(small.v, 1);
  assert.equal(small.fit, true);
  assert.equal(small.bg, '#14161F,#1F2333');
  assert.equal(small.scheme, 'dark');
  assert.deepEqual(small.widget, {
    url: 'fang://today',
    refreshMinutes: 30,
    accent: '#F59E0B',
    pad: 14,
    family: 'small',
  });

  // Audit passes cleanly with zero errors and zero warnings
  const smallAudit = auditScreenUX(small);
  assert.deepEqual(smallAudit.errors, []);
  assert.deepEqual(smallAudit.warnings, []);

  // Medium renders the extra child row with `lu` and button with `href`
  const medJson = mod.todayWidget.renderWidget('medium', JSON.stringify({ streak: 7, title: 'Morning News', progress: 0.6 }));
  const med = JSON.parse(medJson);
  assert.equal(med.widget.family, 'medium');
  const rootStack = med.body[0];
  const actionRow = rootStack.c[3];
  assert.equal(actionRow.lu, 'fang://episode/42');
  const btn = actionRow.c[1];
  assert.equal(btn.href, 'fang://play/42');
});

test('auditWidgetUX rejects unsupported primitives and warns on missing deep links', () => {
  const badWidget = {
    v: 1,
    fit: true,
    widget: { family: 'small' },
    body: [
      { t: 'input', k: 'text', v: '' },
      { t: 'list', c: [] },
    ],
  };

  const res = auditWidgetUX(badWidget);
  assert.equal(res.errors.filter((e) => e.rule === 'widget-unsupported-primitive').length, 2);
  assert.equal(res.warnings.filter((w) => w.rule === 'widget-missing-url').length, 1);
});

test('widget emit accepts a wire command and preserves its string fields', async () => {
  const mod = await bundleWidget(`
    import { defineMatchWidget } from 'match-jsx';
    import { Widget, Text } from 'match-jsx/components';
    export default defineMatchWidget({ id:'command', version:'1', render({emit}) {
      emit({c:'probe', value:'abc'});
      return <Widget><Text>OK</Text></Widget>;
    }});
  `);
  const session = mod.default.createSession();
  session.screenJson();
  assert.deepEqual(JSON.parse(session.commandsJson()), [{c:'probe',value:'abc'}]);
});
