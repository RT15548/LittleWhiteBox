import{c as O,n as x,r as A}from"./custom-tools-CsEpwVZp.js";import{l as N}from"./scene-planner-layout-Dvw5X_Ox.js";var h="xbCustomTool";function k(o){return`(() => {
    const KEY = ${JSON.stringify(h)};
    const TOKEN = ${JSON.stringify(String(o))};
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    let definition = null;
    const reply = (payload) => parent.postMessage({ [KEY]: TOKEN, ...payload }, '*');
    addEventListener('message', async (event) => {
        const message = event.data;
        if (!message || message[KEY] !== TOKEN) return;
        try {
            if (message.type === 'define') {
                const produced = await new AsyncFunction(message.code)();
                if (!produced || typeof produced !== 'object') throw new Error('代码必须 return 一个对象：{ name, description, parameters, action }');
                if (typeof produced.action !== 'function') throw new Error('代码返回的对象里缺少 action 函数');
                definition = produced;
                reply({ id: message.id, ok: true, value: JSON.parse(JSON.stringify({
                    name: produced.name,
                    description: produced.description,
                    parameters: produced.parameters,
                    stealth: produced.stealth === true,
                })) });
            } else if (message.type === 'invoke') {
                if (!definition) throw new Error('工具尚未定义');
                const result = await definition.action(message.args);
                reply({ id: message.id, ok: true, value: typeof result === 'string' || result === undefined ? result : JSON.stringify(result) });
            }
        } catch (error) {
            reply({ id: message.id, ok: false, error: String((error && error.message) || error) });
        }
    });
    reply({ type: 'ready' });
})();`}function L(o=Math.random){return Array.from({length:4},()=>Math.floor(o()*4294967295).toString(36)).join("")}function v(){const o=new Error("已取消");return o.name="AbortError",o}function K(o){return function(w){const y=o.defaultView,a=o.createElement("iframe");a.setAttribute("sandbox","allow-scripts"),a.setAttribute("aria-hidden","true"),a.setAttribute("tabindex","-1"),a.style.display="none",a.srcdoc=w;let c=null;const f=u=>{u.source===a.contentWindow&&c?.(u.data)};return y.addEventListener("message",f),(o.body||o.documentElement).appendChild(a),{post:u=>a.contentWindow?.postMessage(u,"*"),onMessage(u){c=u},dispose(){y.removeEventListener("message",f),c=null,a.remove()}}}}function j({document:o,createFrame:g=o?K(o):null,timeoutMs:w=x,defineTimeoutMs:y=A,random:a=Math.random}={}){if(typeof g!="function")throw new TypeError("createSandboxToolHost 需要 document 或 createFrame");const c=new Map,f=new Map;let u=0;function m(e){const t=c.get(e);if(t){c.delete(e),t.frame.dispose();for(const n of t.pending.values())n.reject(n.failure||new Error("沙盒已关闭"));t.pending.clear();for(const[n,r]of Array.from(f))r===e&&f.delete(n)}}function S(e){m(e);const t=L(a),n=new Map;let r;const d=new Promise(s=>{r=s}),i=g(`<!doctype html><meta charset="utf-8"><script>${k(t)}<\/script>`),l={frame:i,pending:n,ready:d,token:t};return i.onMessage(s=>{if(!s||s[h]!==t)return;if(s.type==="ready"){r();return}const p=n.get(s.id);p&&(n.delete(s.id),s.ok?p.resolve(s.value):p.reject(new Error(String(s.error||"工具执行失败"))))}),c.set(e,l),l}async function b(e,t,{limitMs:n,signal:r,label:d}){const i=c.get(e);if(!i)throw new Error("沙盒不存在");if(r?.aborted)throw m(e),v();const l=++u;let s=null,p=null;try{return await new Promise((T,M)=>{const E={resolve:T,reject:M};i.pending.set(l,E),s=setTimeout(()=>{E.failure=new Error(`${d}超时（${Math.round(n/1e3)} 秒），已终止这段代码`),m(e)},n),p=()=>{E.failure=v(),m(e)},r?.addEventListener?.("abort",p,{once:!0}),i.ready.then(()=>{i.pending.has(l)&&i.frame.post({[h]:i.token,id:l,...t})})})}finally{clearTimeout(s),r?.removeEventListener?.("abort",p),i.pending.delete(l)}}return{async define(e,t,{signal:n}={}){N(t);const r=String(e);S(r);let d;try{d=await b(r,{type:"define",code:String(t??"")},{limitMs:y,signal:n,label:"读取工具定义"})}catch(i){throw m(r),i}return typeof d?.name=="string"&&d.name.trim()&&f.set(d.name.trim(),r),d},async invoke(e,t,{signal:n}={}){const r=f.get(String(e));if(r===void 0)throw new Error(`没有名为 ${e} 的自定义工具`);return O(await b(r,{type:"invoke",args:t},{limitMs:w,signal:n,label:`工具 ${e} 执行`}))},dispose(){for(const e of Array.from(c.keys()))m(e)}}}export{j as t};
