import { describe,it,expect,vi } from "vitest";
import { BIOBUZZ_HANDSHAKE_LEASE_MS,BIOBUZZ_LONE_PRIVATE_LOBBY_MS,BIOBUZZ_WAITING_LOBBY_MS,BiobuzzRooms } from "./biobuzzRooms";
import { NEUTRAL } from "../generated/games/biobuzz/types";
import type { ServerMessage } from "../generated/games/biobuzz/protocol";
function harness(maxRooms=5,persist?:ConstructorParameters<typeof BiobuzzRooms>[0]["persist"]){
 let now=1000;const rooms=new BiobuzzRooms({maxRooms,socketUrl:"ws://localhost/play",now:()=>now,persist});
 function client(action:"create"|"join"|"queue"="create",code?:string){
  const session=rooms.admit(action,code);let last:ServerMessage|null=null;
  const close=vi.fn();const peer={send:(m:ServerMessage)=>{last=m;},close};
  const connection=rooms.attach(session.roomId,session.token,peer);
  return {session,connection,peer,close,get last(){return last;}};
 }
 const advance=(ticks:number)=>{for(let i=0;i<ticks;i++){now+=1000/60;rooms.step();}};
 return {rooms,client,advance,elapse:(ms:number)=>{now+=ms;rooms.step();}};
}
describe("BIOBUZZ room authority",()=>{
 it("accepts auto lock toggles and validates and applies sustained driver controls",()=>{
  const h=harness(),a=h.client();
  a.connection.receive({type:"configure",seats:["human","empty","empty","empty"]});
  const auto={version:1,name:"Lock",alliance:"red",start:{x:-1.1,y:1.6038,heading:-Math.PI/2},steps:[{kind:"lockOn",enabled:true},{kind:"shoot",count:1,speed:2},{kind:"lockOn",enabled:false}]};
  expect(()=>a.connection.receive({type:"ready",auto:{...auto,steps:[{kind:"lockOn",enabled:"yes"}]}})).toThrow("Invalid auto step");
  a.connection.receive({type:"ready",auto});a.connection.receive({type:"start"});h.advance(600);
  const afterAuto=a.last;if(afterAuto?.type!=="snapshot")throw new Error("Expected authoritative snapshot");
  expect(afterAuto.state.robots[0].inventory).toHaveLength(3);expect(afterAuto.state.hives[0].cells[0]).toHaveLength(4);
  h.advance(1680);
  for(let sequence=0;sequence<120;sequence++){
   a.connection.receive({type:"input",sequence,input:{...NEUTRAL,lockOn:true,aimFlower:true,shoot:true,shootHeld:true,depositHeld:false}});h.advance(2);
  }
  expect(a.last).toMatchObject({type:"snapshot",state:{robots:[expect.objectContaining({inventory:[]})]}});h.rooms.close();
 });
 it("validates and locks each player's own mechanism configuration",()=>{
  const h=harness(),a=h.client(),b=h.client("join",a.session.code),setup={shooter:"back",deposit:"front",intake:"both",intakeContents:"pollen",turret:true,driveSpeed:.8,turnSpeed:Math.PI/2} as const;
  a.connection.receive({type:"configure",seats:["human","empty","human","empty"]});
  expect(()=>b.connection.receive({type:"robot",setup:{...setup,intake:"left"}})).toThrow("Invalid robot");
  for(const bad of [{turret:"yes"},{driveSpeed:30},{turnSpeed:0},{intakeContents:"nectar"},{intakeContents:null}])expect(()=>b.connection.receive({type:"robot",setup:{...setup,...bad}})).toThrow("Invalid robot");
  b.connection.receive({type:"robot",setup});
  expect(a.last).toMatchObject({type:"lobby",lobby:{robotSetups:[{shooter:"front",deposit:"front",intake:"front"},{shooter:"front",deposit:"front",intake:"front"},setup,{shooter:"front",deposit:"front",intake:"front"}]}});
  for(const p of [a,b])p.connection.receive({type:"ready",auto:null});
  expect(()=>b.connection.receive({type:"robot",setup})).toThrow("locked");a.connection.receive({type:"start"});h.advance(6);
  expect(a.last).toMatchObject({type:"snapshot",state:{robots:expect.arrayContaining([expect.objectContaining({id:2,setup})])}});
  expect(()=>b.connection.receive({type:"robot",setup})).toThrow("locked");
  expect(()=>b.connection.receive({type:"input",sequence:0,input:{...NEUTRAL,deposit:"yes"}})).toThrow("Invalid");
  expect(()=>b.connection.receive({type:"input",sequence:0,input:{...NEUTRAL,aimFlower:"yes"}})).toThrow("Invalid");
  for(const bad of [{aim:"yes"},{lockOn:"yes"},{lockOn:null},{shootHeld:"yes"},{shootHeld:null},{depositHeld:"yes"},{depositHeld:null},{turretTurn:Infinity},{turretTurn:2}])expect(()=>b.connection.receive({type:"input",sequence:0,input:{...NEUTRAL,...bad}})).toThrow("Invalid");
  b.connection.detach();h.elapse(3001);h.rooms.attach(b.session.roomId,b.session.token,b.peer);h.advance(6);
  expect(a.last).toMatchObject({type:"snapshot",state:{robots:expect.arrayContaining([expect.objectContaining({id:2,controller:"human",setup})])}});h.rooms.close();
 });
 it("allocates four unique seats and rejects forged player tokens",()=>{
  const h=harness(),a=h.client(),b=h.client("join",a.session.code),c=h.client("join",a.session.code),d=h.client("join",a.session.code);
  expect(new Set([a,b,c,d].map(p=>p.session.seat)).size).toBe(4);
  expect(()=>h.client("join",a.session.code)).toThrow("no open");
  expect(()=>h.rooms.attach(a.session.roomId,"x".repeat(43),a.peer)).toThrow("expired");
  h.rooms.close();expect(a.close).toHaveBeenCalled();
 });
 it("checks host ownership, ready state, and bounded inputs",()=>{
  const h=harness(),a=h.client(),b=h.client("join",a.session.code);
  expect(()=>b.connection.receive({type:"configure",seats:["human","empty","human","empty"]})).toThrow("creator");
  a.connection.receive({type:"configure",seats:["human","empty","human","empty"]});
  expect(()=>a.connection.receive({type:"start"})).toThrow("ready");
  for(const p of [a,b])p.connection.receive({type:"ready",auto:null});
  expect(()=>a.connection.receive({type:"ready",auto:null})).toThrow("locked");
  a.connection.receive({type:"start"});h.advance(2280);
  a.connection.receive({type:"input",sequence:0,input:{...NEUTRAL,y:-1}});h.advance(12);
  expect(()=>a.connection.receive({type:"input",sequence:0,input:NEUTRAL})).toThrow("order");
  expect(()=>a.connection.receive({type:"input",sequence:1,input:{...NEUTRAL,x:Infinity}})).toThrow("Invalid");
  expect(()=>a.connection.receive({type:"input",sequence:1,input:{...NEUTRAL,aimHive:"yes"}})).toThrow("Invalid");
  a.connection.receive({type:"input",sequence:1,input:{...NEUTRAL,aimHive:true,shoot:true}});h.advance(6);
  expect(a.last).toMatchObject({type:"snapshot",state:{robots:expect.arrayContaining([expect.objectContaining({id:0,shotStatus:"aiming"})])}});
  expect(()=>a.connection.receive({type:"configure",seats:["human","empty","human","empty"]})).toThrow("locked");
  h.rooms.close();
 });
 it("fills public matches with bots and offers local play to a lone player",()=>{
  const h=harness(),a=h.client("queue");h.elapse(30001);expect(a.last).toMatchObject({type:"lobby",lobby:{status:"local-offer"}});
  const b=h.client("queue"),c=h.client("queue");expect(b.session.roomId).toBe(c.session.roomId);
  h.elapse(30001);expect(c.last).toMatchObject({type:"lobby",lobby:{status:"running",seats:["human","standard","human","standard"]}});
  h.rooms.close();
 });
 it("reconnects only during the lease and replaces disconnected control",()=>{
  const h=harness(),a=h.client(),b=h.client("join",a.session.code);
  a.connection.receive({type:"configure",seats:["human","empty","human","empty"]});a.connection.receive({type:"ready",auto:null});b.connection.receive({type:"ready",auto:null});a.connection.receive({type:"start"});
  a.connection.detach();h.elapse(3001);h.advance(6);
  expect(b.last).toMatchObject({type:"snapshot",state:{robots:expect.arrayContaining([expect.objectContaining({id:0,controller:"standard"})])}});
  const resumed=h.rooms.attach(a.session.roomId,a.session.token,a.peer);resumed.detach();h.elapse(30001);
  expect(()=>h.rooms.attach(a.session.roomId,a.session.token,a.peer)).toThrow("expired");h.rooms.close();
 });
 it("ends one authoritative match and persists only the final result",async()=>{
  const persist=vi.fn().mockResolvedValue(undefined),h=harness(5,persist),a=h.client();
  a.connection.receive({type:"configure",seats:["human","empty","empty","empty"]});a.connection.receive({type:"ready",auto:null});a.connection.receive({type:"start"});
  h.advance(158*60+35);expect(persist).toHaveBeenCalledTimes(1);expect(persist.mock.calls[0][1].phase).toBe("finished");
  h.rooms.close();
 });
 it("bounds failed-result retries while preserving the final score",async()=>{
  const persist=vi.fn().mockRejectedValue(new Error("storage unavailable")),h=harness(5,persist),a=h.client();
  a.connection.receive({type:"configure",seats:["human","empty","empty","empty"]});a.connection.receive({type:"ready",auto:null});a.connection.receive({type:"start"});
  h.advance(9515);await Promise.resolve();h.advance(1);await Promise.resolve();h.advance(1);await Promise.resolve();h.advance(10);
  expect(persist).toHaveBeenCalledTimes(3);expect(a.last).toMatchObject({type:"error",message:expect.stringContaining("on-screen score")});h.rooms.close();
 });
 it("drains admission, expires rooms, and fails closed on lost worlds",()=>{
  const h=harness(1),a=h.client();expect(()=>h.client()).toThrow("capacity");
  h.rooms.drain();expect(()=>h.client()).toThrow("restarting");h.rooms.interruptAll();expect(a.last).toMatchObject({type:"lobby",lobby:{status:"interrupted"}});
  h.elapse(31000);expect(h.rooms.size).toBe(0);expect(()=>h.rooms.attach(a.session.roomId,a.session.token,a.peer)).toThrow("interrupted");
 });
 it("rejects unknown rooms and hostile messages",()=>{
  const h=harness(),a=h.client();expect(()=>h.client("join","00000000")).toThrow("unavailable");
  expect(()=>a.connection.receive({type:"configure",seats:["empty","empty","empty","empty"]})).toThrow("Invalid");
  for(let i=0;i<59;i++)a.connection.receive({type:"input",sequence:i,input:NEUTRAL});
  expect(()=>a.connection.receive({type:"input",sequence:60,input:NEUTRAL})).toThrow("Too many");
  h.rooms.close();
 });
 it("releases a private lobby held by one player sooner than a lobby with guests",()=>{
  const h=harness(1),a=h.client();
  h.elapse(BIOBUZZ_LONE_PRIVATE_LOBBY_MS-1000);expect(h.rooms.size).toBe(1);
  h.elapse(1001);expect(h.rooms.size).toBe(0);expect(a.close).toHaveBeenCalled();
  expect(()=>h.rooms.attach(a.session.roomId,a.session.token,a.peer)).toThrow("expired");
  expect(h.client("queue").session.seat).toBe(0);h.rooms.close();
  const g=harness(1),host=g.client();g.client("join",host.session.code);
  g.elapse(BIOBUZZ_LONE_PRIVATE_LOBBY_MS+1000);expect(g.rooms.size).toBe(1);
  g.elapse(BIOBUZZ_WAITING_LOBBY_MS-BIOBUZZ_LONE_PRIVATE_LOBBY_MS);expect(g.rooms.size).toBe(0);
  expect(BIOBUZZ_LONE_PRIVATE_LOBBY_MS).toBeLessThan(BIOBUZZ_WAITING_LOBBY_MS);
 });
 it("expires unattached HTTP reservations quickly and evicts local-offer rooms at capacity",()=>{
  const h=harness(1);
  h.rooms.admit("create");
  h.elapse(BIOBUZZ_HANDSHAKE_LEASE_MS+1);expect(h.rooms.size).toBe(0);
  const lone=h.client("queue");h.elapse(30001);expect(lone.last).toMatchObject({type:"lobby",lobby:{status:"local-offer"}});
  const nextHost=h.client("create");
  expect(lone.close).toHaveBeenCalled();expect(nextHost.session.seat).toBe(0);
  h.rooms.close();
 });
 it("evicts finished and interrupted rooms immediately under maxRooms capacity pressure",async()=>{
  const persist=vi.fn().mockResolvedValue(undefined),h=harness(1,persist),a=h.client();
  a.connection.receive({type:"configure",seats:["human","empty","empty","empty"]});
  a.connection.receive({type:"ready",auto:null});
  a.connection.receive({type:"start"});
  h.advance(158*60+35);
  await Promise.resolve();
  expect(h.rooms.size).toBe(1);
  const nextMatch=h.client();
  expect(nextMatch.session.roomId).not.toBe(a.session.roomId);
  h.rooms.interruptAll();
  const afterInterrupt=h.client();
  expect(afterInterrupt.session.roomId).not.toBe(nextMatch.session.roomId);
  h.rooms.close();
 });
 it("retains a finished room while persistence is in flight so failed attempts can retry (FA-22)",async()=>{
  let rejectFirst!:(err:Error)=>void;
  const persist=vi.fn()
    .mockImplementationOnce(()=>new Promise<void>((_res,rej)=>{rejectFirst=rej;}))
    .mockResolvedValueOnce(undefined);
  const h=harness(1,persist),a=h.client();
  a.connection.receive({type:"configure",seats:["human","empty","empty","empty"]});
  a.connection.receive({type:"ready",auto:null});
  a.connection.receive({type:"start"});
  h.advance(158*60+35);
  expect(persist).toHaveBeenCalledTimes(1);
  // While attempt 1 is still in flight, neither leaving nor capacity pressure evicts the room.
  a.connection.receive({type:"leave"});
  expect(h.rooms.size).toBe(1);
  expect(()=>h.client()).toThrow("capacity");
  rejectFirst(new Error("transient firestore error"));
  await Promise.resolve();
  await Promise.resolve();
  // Next tick triggers retry #2, which resolves and lets the empty finished room clean up.
  h.advance(1);
  expect(persist).toHaveBeenCalledTimes(2);
  await Promise.resolve();
  await Promise.resolve();
  h.advance(1);
  expect(h.rooms.size).toBe(0);
  h.rooms.close();
 });
});
