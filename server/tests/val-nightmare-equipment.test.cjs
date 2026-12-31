"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const { scenario, boot } = require("./helpers/scenario.cjs");
const root = require("path").resolve(__dirname, "..");
const Common = require("../plugins/bosses/nightmare/Common.Nightmare");
const Dream = require("../plugins/bosses/nightmare/Dream.Nightmare");
const Specials = require("../plugins/bosses/nightmare/Specials.Nightmare");
for (const phosani of [true, false]) {
test((phosani ? "Phosani" : "Nightmare") + ": equipment stays unchanged through the fight unless the player changes it", { timeout: 60000 }, async t => {
 const core = await boot();
 const { PluginManager: PM } = require("../dist/plugins/PluginManager");
 const { ItemContainer } = require("../dist/game/model/container/ItemContainer");
 const { Equipment } = require("../dist/game/model/container/impl/Equipment");
 const old = PM.getPluginConfig;
 const defs = new Map();
 function walk(dir) {
  for (const e of fs.readdirSync(dir,{withFileTypes:true})) {
   const f=require("path").join(dir,e.name);
   if(e.isDirectory()) walk(f);
   else if(e.name.endsWith(".plugin.js")) {
    const c=require.cache[require.resolve(f)];
    for(const [k,v] of Object.entries(c?.exports?.config||{})) if(k.startsWith("Val:")) defs.set(k,v);
   }
  }
 }
 walk(root+"/plugins");
 PM.getPluginConfig=function(k,fallback){
   const v=defs.get(k);
   if(v && /on/i.test(String(v.defaultText||"").split(";")[0]) && /live/i.test(String(v.defaultText||""))) return true;
   return old.call(this,k,fallback);
 };
 const oldTest=process.env.NODE_TEST_CONTEXT;
 delete process.env.NODE_TEST_CONTEXT;
 const argv=process.argv.slice();
 process.argv=process.argv.filter(x=>x!=="--test");
 t.after(()=>{PM.getPluginConfig=old; if(oldTest!==undefined)process.env.NODE_TEST_CONTEXT=oldTest;process.argv=argv;});
 const s=await scenario(t,{at:phosani?[3808,9779,1]:[3808,9756,1],name:phosani?"GearP":"GearN",
   skills:{hitpoints:99,attack:99,strength:99,defence:99,ranged:99,magic:99,prayer:99},
   equipment:["Neitiznot faceguard","Infernal cape","Amulet of rancour","Soulreaper axe","Fighter torso","Bandos tassets","Barrows gloves","Primordial boots","Ultor ring"],
   inventory:["Ancestral robe top","Ancestral robe bottom","Tumeken's shadow","Occult necklace","Shark"]});
 const p=s.player;
 p.setPlayerBot(false);
 p.setAttribute(p.constructor.INFINITE_HEALTH_ATTRIBUTE ?? require("../dist/game/entity/impl/player/Player").Player.INFINITE_HEALTH_ATTRIBUTE,true);
 for(const k of [Common.SHURA_INTRO_ATTRIBUTE,Common.PHOSANI_INTRO_ATTRIBUTE,Common.SKIP_WARNING_ATTRIBUTE,Common.PHOSANI_SKIP_WARNING_ATTRIBUTE])p.setAttribute(k,true);
 const snap=()=>p.getEquipment().getItems().map((it,i)=>it&&it.getId()>=0?i+":"+it.getId()+"x"+it.getAmount():null).filter(Boolean).join(",");
 const inv=()=>p.getInventory().getItems().map((it,i)=>it&&it.getId()>=0?i+":"+it.getId()+"x"+it.getAmount():null).filter(Boolean).join(",");
 let prev=snap(),prevInv=inv();
 assert.equal(prev.split(",").filter(Boolean).length,9,"all test equipment is worn: "+prev);
 const initial=prev;
 const changes=[];
 let inCheck=false;
 const check=(method)=>{
  if(inCheck)return;inCheck=true;
  try{
   const now=snap(),ni=inv();
   if(now!==prev){
    changes.push({method,before:prev,after:now,stack:new Error().stack});
    prev=now;
   }
   if(ni!==prevInv){
    changes.push({method,inventoryBefore:prevInv,inventoryAfter:ni,stack:new Error().stack});
    prevInv=ni;
   }
  }finally{inCheck=false;}
 };
 const protos=[ItemContainer.prototype,Equipment.prototype];
 for(const proto of protos)for(const k of Object.getOwnPropertyNames(proto)){
   const d=Object.getOwnPropertyDescriptor(proto,k);
   if(!d||typeof d.value!=="function"||k==="constructor")continue;
   const fn=d.value;
   t.mock.method(proto,k,function(...args){
     const result=fn.apply(this,args);
     if(this===p.getEquipment()||this===p.getInventory())check(k);
     return result;
   });
 }
 const messages=[];
 const send=p.sendMessage.bind(p);
 t.mock.method(p,"sendMessage",function(m,...rest){messages.push(String(m));return send(m,...rest);});
 let d;
 t.after(()=>{
   if(d&&!d.ended){d.removePlayer(p);p.setArea(null);d.end();}
   p.setPlayerBot(true);
 });
 const tick=async(n=1)=>{
  for(let i=0;i<n;i++){
   await s.ticks(1);
   check("tick");
   if(!d)d=Dream.dreamOf(p);
   if(p.getHitpoints()>0 && p.getHitpoints()<99 && !p.isDyingReturn())p.setHitpoints(99);
  }
 };
 if(phosani)Dream.drinkFromPool(p);
 else{
  const npc=core.NPC.create(9460,new core.Location(3806,9757,1));
  PM.emitNpcInteraction({player:p,npc,npcId:9460,npcIndex:npc.getIndex(),clickType:1,handled:false});
 }
 await tick(6);
 d=Dream.dreamOf(p);
 if(!d)throw Error("no dream "+messages.join(" | "));
 let swapped;
 const f=d.fight;
 f.events=[];f.awaken(false);
 await tick(10);
 for(let phase=1;phase<=3;phase++){
   for(let i=0;i<80&&f.stage!=="shield";i++)await tick();
   if(phase===2){
     // The normal equip action is still available to the player during the fight.
     assert.deepEqual(changes,[]);
     const { EquipPacketListener } = require("../dist/net/packet/impl/EquipPacketListener");
     const item=p.getInventory().getItems().find(it=>it && it.getId()===21021);
     assert.ok(item);
     EquipPacketListener.equipFromInventory(p,{getId:()=>item.getId(),getSlot:()=>p.getInventory().getItems().indexOf(item)});
     assert.equal(p.getEquipment().getItems()[4].getId(),21021);
     swapped=snap();
     prev=snap();prevInv=inv();changes.length=0;
   }
   p.getCombat().attack(f.boss);
   for(const name of ["Claws","Husks","Flowers","Parasites","Spores","Surge"]){
     if(f.stage!=="shield")break;
     Specials.interrupt(f);
     require("../plugins/bosses/nightmare/"+name+".Nightmare").start(f,p);
     await tick(5);
   }
   require("../plugins/bosses/nightmare/Specials.Nightmare").curse(f);
   await tick(8);
   for(let i=0;i<40&&f.stage!=="shield";i++)await tick();
   if(f.stage==="shield"){f.shield=0;f.shieldBroken();}
   await tick(2);
   if(f.stage==="totems"){
    for(const totem of f.totems){totem.charge=f.totemMax;totem.charged=true;}
    f.totemsCharged();
   }
   await tick(25);
 }
 await tick(10);
 assert.deepEqual(changes,[]);
 assert.notEqual(swapped,initial);
 assert.ok(f.phase>=3 || f.stage==="dead","the fight reached its later phases");

 assert.equal(snap(),swapped,"the player equipment swap persists");
});
}
