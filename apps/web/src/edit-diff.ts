export type DiffRow = {kind:'same'|'remove'|'add',left?:number,right?:number,text:string}

// Match each line to the next occurrence on the other side. An increasing
// subsequence of those matches supplies anchors without a quadratic matrix.
export function lineDiff(original:string,draft:string) {
  const left=original.split(/\r\n?|\n/)
  const right=draft.split(/\r\n?|\n/)
  let start=0, a=left.length,b=right.length
  while(start<a && start<b && left[start]===right[start]) start++
  while(a>start && b>start && left[a-1]===right[b-1]) {a--;b--}
  const positions=new Map<string,number[]>()
  for(let j=b-1;j>=start;j--) {
    const line=right[j]
    if(!positions.has(line)) positions.set(line,[])
    positions.get(line)!.push(j)
  }
  const indexes:number[]=[],matches:number[]=[],previous:number[]=[]
  for(let i=start;i<a;i++) {
    const j=positions.get(left[i])?.pop()
    if(j===undefined) continue
    let lo=0,hi=indexes.length
    while(lo<hi) {
      const mid=(lo+hi)>>>1
      if(matches[indexes[mid]]<j) lo=mid+1
      else hi=mid
    }
    previous[i]=lo?indexes[lo-1]:-1
    indexes[lo]=i
    matches[i]=j
  }
  const anchors:number[]=[]
  for(let i=indexes.at(-1)??-1;i>=0;i=previous[i]) anchors.push(i)
  const rows:DiffRow[]=[]
  let i=0,j=0
  function same() {rows.push({kind:'same',text:left[i],left:++i,right:++j})}
  function changes(to:number,end:number) {
    while(i<to) rows.push({kind:'remove',text:left[i],left:++i})
    while(j<end) rows.push({kind:'add',text:right[j],right:++j})
  }
  while(i<start) same()
  for(const anchor of anchors.reverse()) {
    changes(anchor,matches[anchor])
    same()
  }
  changes(a,b)
  while(i<left.length) same()
  return rows
}

// Context is collapsed only between unchanged lines. Every edit remains
// visible and can be reviewed in order regardless of document size.
export function diffContext(rows:DiffRow[],context=2) {
  const visible:(DiffRow|number)[]=[]
  for(let i=0;i<rows.length;) {
    if(rows[i].kind!=='same') {visible.push(rows[i++]);continue}
    const start=i
    while(i<rows.length && rows[i].kind==='same') i++
    const leading=start?context:0
    const trailing=i===rows.length?0:context
    if(i-start<=leading+trailing+1) visible.push(...rows.slice(start,i))
    else {
      visible.push(...rows.slice(start,start+leading))
      visible.push(i-start-leading-trailing)
      visible.push(...rows.slice(i-trailing,i))
    }
  }
  return visible
}
