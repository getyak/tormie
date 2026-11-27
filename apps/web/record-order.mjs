/** Capture chronology with the same deterministic ID tie break as the service. */
export function compareRecordOrder(left,right,sort='newest') {
 if(!left||!right)return 0;
 const stamp=record=>Date.parse(record?.captured_at||record?.capturedAt||record?.createdAt||record?.created_at)||0;
 const time=stamp(left)-stamp(right);
 const id=left.id===right.id?0:left.id<right.id?-1:1;
 return (sort==='oldest'?1:-1)*(time||id);
}
export function hasSortScope(result,sort='newest') {
 return result.sort_scope===sort || sort==='newest'&&result.sort_scope===undefined;
}
