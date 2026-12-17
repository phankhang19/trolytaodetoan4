// Exact rational arithmetic for grade 4; no eval, no partial equation matching.
type R = [number, number];
function gcd(a:number,b:number):number { a=Math.abs(a); b=Math.abs(b); while(b){const t=a%b;a=b;b=t;} return a||1; }
function rat(n:number,d=1):R { if(!Number.isSafeInteger(n)||!Number.isSafeInteger(d)||!d)throw Error('unsupported rational'); const g=gcd(n,d)*(d<0?-1:1); return [n/g,d/g]; }
export function normalizeMath(s:string):string {return s.replace(/\\(?:dfrac|tfrac|frac)\s*\{\s*(\d+)\s*\}\s*\{\s*(\d+)\s*\}/g,'$1/$2').replace(/[−–]/g,'-').replace(/\u00a0/g,' ');}
export function rationalExpression(s:string):R|null {
  try { const src=normalizeMath(s).trim().replace(/(?<=\d)\s+(?=\d{3}(?!\d))/g,'').replace(/\s+/g,''); const tokens=src.match(/\d+(?:\/\d+)?|[()+\-×x*:÷]/g)||[]; if(!tokens.length||tokens.join('')!==src)return null; let i=0;
    const atom=():R=>{const t=tokens[i++];if(t==='('){const a=sum();if(tokens[i++]!==')')throw Error('parenthesis');return a;}if(!t||!/^\d/.test(t))throw Error('atom');const [a,b='1']=t.split('/');return rat(+a,+b);};
    const product=():R=>{let a=atom();while(i<tokens.length&&/^[×x*:÷]$/.test(tokens[i])){const op=tokens[i++],b=atom();a=op===':'||op==='÷'?rat(a[0]*b[1],a[1]*b[0]):rat(a[0]*b[0],a[1]*b[1]);}return a;};
    const sum=():R=>{let a=product();while(i<tokens.length&&/^[+-]$/.test(tokens[i])){const op=tokens[i++],b=product();a=rat(a[0]*b[1]+(op==='+'?1:-1)*b[0]*a[1],a[1]*b[1]);}return a;};
    const result=sum();return i===tokens.length?result:null;
  }catch{return null;}
}
export function sameRational(a:R,b:R):boolean{return a[0]===b[0]&&a[1]===b[1];}
export function inspectFractionChains(s:string):{checked:number;incorrect:string[];remaining:string}{
  let checked=0;const incorrect:string[]=[]; // A colon after a named common denominator introduces an explanation, not division.
  // Keep genuine expressions such as 8 : 1/4 = 32 intact.
  const proseSeparated = normalizeMath(s).replace(/(mẫu\s*số\s*chung\s*(?:là|bằng)\s*\d+)\s*:/giu, '$1;');
  const remaining=proseSeparated.replace(/(?<![\d/])[\d(?][\d? \t/()+\-×x*:÷]*=[\d? \t/()+\-×x*:÷=]+/g,(m:string)=>{if(!m.includes('/'))return m; if(m.includes('?'))return ' '; const parts=m.split('=').map(rationalExpression);if(parts.length<2||parts.some(p=>p===null))return ' ';checked++;if(parts.some(p=>!sameRational(parts[0]!,p!)))incorrect.push(m.trim());return ' ';});return {checked,incorrect,remaining};
}
