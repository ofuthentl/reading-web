import{af as H}from"./api-G6GhuvKa.js";import{P as M}from"./shelfTagPresets-DJHDV5Bz.js";import"./index-D2ozn51V.js";const F="https://graphql.anilist.co",_=6e3,k=45,b=new Set(M),C={action:"Action",adventure:"Adventure",comedy:"Comedy","dark fantasy":"Dark Fantasy",drama:"Drama",ecchi:"Ecchi",fantasy:"Fantasy","female protagonist":"Female Protagonist","video games":"Game","virtual world":"Game","full dive":"Game",game:"Game",harem:"Harem","female harem":"Harem","male harem":"Harem","mixed gender harem":"Harem",iyashikei:"Healing",healing:"Healing",historical:"Historical",horror:"Horror",isekai:"Isekai",magic:"Magic","martial arts":"Martial Arts",mecha:"Mecha",military:"Military",mystery:"Mystery","post-apocalyptic":"Post-Apocalyptic",psychological:"Psychological",romance:"Romance",school:"School Life","school life":"School Life","sci-fi":"Sci-Fi",seinen:"Seinen",shoujo:"Shoujo",shounen:"Shounen","slice of life":"Slice of Life","slow life":"Slow Life",sports:"Sports","super power":"Super Power",supernatural:"Supernatural",tragedy:"Tragedy",tsundere:"Tsundere",yandere:"Yandere",yuri:"Yuri","girls' love":"Yuri"},R=`
query SearchLightNovels($search: String!, $perPage: Int!) {
  Page(page: 1, perPage: $perPage) {
    media(search: $search, type: MANGA, format: NOVEL, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
      id
      title { romaji english native }
      synonyms
      description(asHtml: false)
      genres
      isAdult
      volumes
      status
      startDate { year }
      tags { name rank isMediaSpoiler isGeneralSpoiler }
      staff(perPage: 8, sort: [RELEVANCE, ID]) {
        edges { role node { name { full } } }
      }
    }
  }
}`;function D(a){if(!a)return null;const o=a.replace(/~![\s\S]*?!~/g,"").replace(/<br\s*\/?>/gi,`
`).replace(/<\/p\s*>/gi,`

`).replace(/<[^>]+>/g,""),t=(new DOMParser().parseFromString(o,"text/html").body.textContent||"").replace(/\r\n?/g,`
`).replace(/\n*\s*(?:\(Source:[^)\n]+\)|\[Written by[^\]]+\])\s*$/gi,"").replace(/\n{3,}/g,`

`).trim().normalize("NFC");return t?t.length>2500?`${t.slice(0,2499).trim()}…`:t:null}function I(a){var e,t,l;let o=null;for(const n of((e=a.staff)==null?void 0:e.edges)||[]){const i=H(((l=(t=n==null?void 0:n.node)==null?void 0:t.name)==null?void 0:l.full)||"");if(!i)continue;const s=((n==null?void 0:n.role)||"").toLowerCase();if(/story|author|original|writer|creator/.test(s))return i.normalize("NFC");!/art|illustrat|design/.test(s)&&!o&&(o=i.normalize("NFC"))}return o}function G(a){const o=new Set(["Light Novel"]);a.isAdult&&o.add("18+");for(const e of a.genres||[]){const t=e?C[e.trim().toLowerCase()]:void 0;t&&b.has(t)&&o.add(t)}for(const e of a.tags||[]){if(!(e!=null&&e.name)||e.isMediaSpoiler||e.isGeneralSpoiler||Number(e.rank??0)<k)continue;const t=C[e.name.trim().toLowerCase()];t&&b.has(t)&&o.add(t)}return Array.from(o).slice(0,16)}async function $(a,o){var n,i,s,y,g,S,A,T,v;const e=new AbortController,t=()=>e.abort();o&&(o.aborted?e.abort():o.addEventListener("abort",t,{once:!0}));const l=window.setTimeout(()=>e.abort(),_);try{const c=await fetch(F,{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({query:R,variables:{search:a,perPage:6}}),signal:e.signal});if(!c.ok)throw new Error(`AniList tạm thời bận (HTTP ${c.status}). Bạn vẫn có thể nhập thủ công.`);const m=await c.json().catch(()=>null),N=((i=(n=m==null?void 0:m.data)==null?void 0:n.Page)==null?void 0:i.media)||[],w=[];for(const r of N){if(!r||typeof r.id!="number")continue;const u=((y=(s=r.title)==null?void 0:s.romaji)==null?void 0:y.trim().normalize("NFC"))||null,p=((S=(g=r.title)==null?void 0:g.english)==null?void 0:S.trim().normalize("NFC"))||null,f=((T=(A=r.title)==null?void 0:A.native)==null?void 0:T.trim().normalize("NFC"))||null,L=new Set,d=[];for(const E of[u,p,f,...r.synonyms||[]]){if(typeof E!="string")continue;const h=E.normalize("NFC").trim().replace(/\s+/g," ").slice(0,180),P=h.toLocaleLowerCase("vi");if(!(!h||L.has(P))&&(L.add(P),d.push(h),d.length>=12))break}w.push({anilistId:r.id,primaryTitle:u||p||f||"Light Novel",titles:{romaji:u,english:p,native:f},altTitles:d,author:I(r),description:D(r.description),mappedTags:G(r),volumes:typeof r.volumes=="number"&&r.volumes>0?r.volumes:null,year:typeof((v=r.startDate)==null?void 0:v.year)=="number"&&r.startDate.year>0?r.startDate.year:null,status:typeof r.status=="string"?r.status:null})}return w}finally{window.clearTimeout(l),o==null||o.removeEventListener("abort",t)}}export{$ as searchAniListDirectBrowser};
