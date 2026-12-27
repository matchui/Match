import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lintWire } from './lint-wire.mjs';

test('fixture checks, fresh globals, tap formats and restored labels', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'match-wire-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'app.js'), `
    let value = '';
    globalThis.__matchBundle = {createSession: () => ({
      update() {}, stateJson: () => value, restore() { value = 'lost' },
      tap(a,x) { if (a !== 'add') return false; value += x; return true },
      screenObject: () => ({ body: [{t:'text', v:value}] })
    })};`);
  fs.writeFileSync(path.join(dir,'app.json'), JSON.stringify({cases:[
    {name:'legacy', taps:['missing']},
    {name:'mixed', strictTaps:true, taps:['add',['add',1],{a:'add',x:'b'},{action:'add',arg:'c'},'missing'], expectText:['1bc']},
    {name:'fresh', expectText:['']},
  ]}));
  const {issues} = lintWire({bundlesDir:dir, fixturesDir:dir});
  assert.equal(issues.length, 2);
  assert.match(issues[0], /app\/mixed: tap #5 "missing"/);
  assert.match(issues[1], /mixed\[restored\]: missing text "1bc"/);
});

test('hand-built vectors flag unsupported path commands before native rendering', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'match-vector-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  fs.writeFileSync(path.join(dir, 'art.js'), `
    globalThis.__matchBundle = {createSession: () => ({
      update() {},
      screenObject: () => ({vecs:{hill:{p:[
        {d:'M0 1L3.2e-5 1C2 2 4 4 1 0Z'},
        {d:'M0 1H4Z'}
      ]}}})
    })};`);
  const {issues} = lintWire({bundlesDir:dir, fixturesDir:dir});
  assert.equal(issues.length,1);
  assert.match(issues[0],/hill.*p\[1\].*unsupported path character "H" at 4/);
});

test('UIKit vector budgets count path data across the entire illustration', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'match-budgets-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  fs.writeFileSync(path.join(dir, 'art.js'), `
    globalThis.__matchBundle = {createSession: () => ({
      update() {},
      screenObject: () => ({vecs:{
        safe:{vb:[0,0,20,20],p:[{d:'M0 0'+'L1 2'.repeat(19999)}]},
        dense:{vb:[0,0,20,20],p:[{d:'M0 0'+'L1 2'.repeat(19999)},{d:'M4 2'}]},
        wide:{vb:[0,0,20,20],p:[{d:'M0 0'+' '.repeat(399997)}]},
        dashed:{vb:[0,0,20,20],p:[{d:'M1 2',da:Array(65).fill(1)}]},
        many:{vb:[0,0,20,20],p:Array(2001).fill({d:'M1 0'})},
        empty:{vb:[0,0,0,20],p:[]},
        stops:{vb:[0,0,20,20],g:[{st:[]}],p:[]}
      }})
    })};`);
  const {issues} = lintWire({bundlesDir:dir, fixturesDir:dir});
  assert.equal(issues.length,6);
  for (const name of ['dense','wide','dashed','many','empty','stops']) {
    assert.ok(issues.some(x => x.includes('['+name+']')),name);
  }
  assert.match(issues.join('\n'),/40002.*40000/);
});

test('only unlabeled steppers display their value as a label', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'match-stepper-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'app.js'), `
    globalThis.__matchBundle = {createSession: () => ({
      update() {}, screenObject: () => ({body:[
        {t:'input',kind:'stepper',v:'12'},
        {t:'input',kind:'stepper',v:'21',label:{t:'text',v:'Seats'}}
      ]})
    })};`);
  fs.writeFileSync(path.join(dir, 'app.json'), JSON.stringify({cases:[
    {name:'values', expectText:['12','Seats','21']},
  ]}));
  const {issues} = lintWire({bundlesDir:dir, fixturesDir:dir});
  assert.equal(issues.length, 1);
  assert.match(issues[0], /missing text "21"/);
});
