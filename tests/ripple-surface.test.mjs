import test from 'node:test';
import assert from 'node:assert/strict';
import {RippleSurface,RIPPLE_SURFACE_CONSTANTS,pickRippleGrid,viscosityToDamping} from '../src/render/ripple-surface.js';

test('HAMEN grid is bounded by device-friendly quality caps',()=>{
  for(const quality of ['HIGH','MID','LOW']){
    const grid=pickRippleGrid(360,640,quality);
    assert.ok(grid.w>=64);
    assert.ok(grid.h>=64);
    assert.ok(grid.w*grid.h<={HIGH:48000,MID:30000,LOW:16000}[quality]);
  }
  assert.equal(RIPPLE_SURFACE_CONSTANTS.fixedStep,1/60);
  assert.equal(RIPPLE_SURFACE_CONSTANTS.maxFrameDelta,.1);
});

test('viscosity curve clamps to the documented HAMEN damping range',()=>{
  assert.equal(viscosityToDamping(-10),.996);
  assert.equal(viscosityToDamping(28),.9652);
  assert.equal(viscosityToDamping(120),.886);
});

test('drop writes current only and never disturbs the Dirichlet boundary',()=>{
  const surface=new RippleSurface();
  surface.resize(360,640,'LOW');
  surface.drop(surface.w/2,surface.h/2,64);
  assert.ok(surface.current.some(value=>value>0));
  assert.equal(surface.previous.every(value=>value===0),true);
  for(let x=0;x<surface.w;x++){
    assert.equal(surface.current[x],0);
    assert.equal(surface.current[(surface.h-1)*surface.w+x],0);
  }
  for(let y=0;y<surface.h;y++){
    assert.equal(surface.current[y*surface.w],0);
    assert.equal(surface.current[y*surface.w+surface.w-1],0);
  }
});

test('fixed-step advancement is deterministic and clips long frame gaps',()=>{
  const one=new RippleSurface();
  const two=new RippleSurface();
  one.resize(360,640,'LOW');
  two.resize(360,640,'LOW');
  one.drop(30,40,64);
  two.drop(30,40,64);
  one.advance(0);
  two.advance(0);
  assert.equal(one.advance(1000),6);
  assert.equal(two.advance(1000),6);
  assert.deepEqual([...one.current],[...two.current]);
  assert.deepEqual([...one.previous],[...two.previous]);
});

test('world synchronization consumes each root tap once and resets on a new round',()=>{
  const surface=new RippleSurface();
  surface.resize(360,640,'LOW');
  const world={mode:'official',layoutId:'fixed',w:360,h:640,taps:1,waves:[{
    id:1,rootTapId:'tap-1',reflectionDepth:0,originX:120,originY:200
  }],reflectionEffects:[]};
  surface.syncWorld(world);
  const first=[...surface.current];
  surface.syncWorld(world);
  assert.deepEqual([...surface.current],first);
  world.taps=0;
  world.waves=[];
  surface.syncWorld(world);
  assert.equal(surface.current.every(value=>value===0),true);
});

test('reflection impulses use unique effect ids and do not duplicate a ripple',()=>{
  const surface=new RippleSurface();
  surface.resize(360,640,'LOW');
  const wave={id:2,rootTapId:'tap-1',reflectionDepth:1};
  const world={
    mode:'official',layoutId:'fixed',w:360,h:640,taps:1,
    waves:[{id:1,rootTapId:'tap-1',reflectionDepth:0,originX:120,originY:200}],
    reflectionEffects:[{id:17,x:120,y:200,kind:'wall',age:0,wave}]
  };
  surface.syncWorld(world);
  const first=[...surface.current];
  surface.syncWorld({...world,reflectionEffects:[{...world.reflectionEffects[0]}]});
  assert.deepEqual([...surface.current],first);
  surface.syncWorld({...world,reflectionEffects:[{...world.reflectionEffects[0],id:18,x:160}]});
  assert.notDeepEqual([...surface.current],first);
});

test('a live reflection effect is injected even when the first frame is delayed',()=>{
  const surface=new RippleSurface();
  surface.resize(360,640,'LOW');
  const world={
    mode:'official',layoutId:'fixed',w:360,h:640,taps:1,
    waves:[],
    reflectionEffects:[{id:42,x:180,y:320,kind:'wall',age:.16,life:.42}]
  };
  surface.syncWorld(world);
  assert.ok(surface.current.some(value=>value>0));
  assert.equal(surface.seenImpulses.has('reflect:42'),true);
});

test('a reset round clears prior impulses even when the previous round had no taps',()=>{
  const surface=new RippleSurface();
  surface.resize(360,640,'LOW');
  const world={
    mode:'official',layoutId:'fixed',roundSequence:1,w:360,h:640,taps:0,
    waves:[{id:1,rootTapId:'tap-1',reflectionDepth:0,originX:120,originY:200}],
    reflectionEffects:[]
  };
  surface.syncWorld(world);
  const first=[...surface.current];
  world.roundSequence=2;
  surface.syncWorld({...world,waves:[{...world.waves[0],id:1,rootTapId:'tap-1'}]});
  assert.deepEqual([...surface.current],first);
  assert.ok(surface.seenImpulses.has('root:tap-1'));
});

test('painting produces transparent highlights without changing height buffers',()=>{
  const surface=new RippleSurface();
  surface.resize(360,640,'LOW');
  surface.drop(30,40,64);
  const current=[...surface.current];
  const pixels=surface.paint();
  assert.equal(pixels.length,surface.w*surface.h*4);
  assert.ok(pixels.some((value,index)=>index%4===3&&value>0));
  assert.deepEqual([...surface.current],current);
});

test('resizing the visual grid cannot replay current-round wave impulses',()=>{
  const surface=new RippleSurface();
  const world={
    mode:'official',layoutId:'fixed',roundSequence:1,w:360,h:640,taps:2,
    waves:[{id:1,rootTapId:'tap-1',reflectionDepth:0,originX:100,originY:200}],
    reflectionEffects:[{id:17,x:120,y:220,age:.15,life:.42}],
    reflectionTapAwards:new Map([['tap-1',{rootTapId:'tap-1',x:145,y:240}]])
  };
  surface.resize(world.w,world.h,'MID');
  surface.syncWorld(world);
  assert.equal(surface.seenImpulses.size,3);
  assert.equal(surface.resize(world.w,world.h,'LOW'),true);
  surface.syncWorld(world);
  assert.ok(surface.current.every(value=>value===0));
  const fresh={...world,reflectionEffects:[...world.reflectionEffects,{id:18,x:175,y:260,age:.16,life:.42}]};
  surface.syncWorld(fresh);
  assert.ok(surface.current.some(value=>value>0));
  assert.equal(surface.seenImpulses.size,4);
  surface.syncWorld({...world,roundSequence:2});
  assert.ok(surface.current.some(value=>value>0));
  assert.equal(surface.seenImpulses.size,3);
});
