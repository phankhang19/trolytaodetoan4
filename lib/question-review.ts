import type { QuestionItem, GradingItem } from './types';
/** Local content integrity, NOT authentication. Explicit teacher action is mandatory. */
export function questionReviewSignature(q:QuestionItem,g?:GradingItem):string {
 const ignored=new Set(['teacherReview','questionHistory','verifiedStatus','verificationNotes','qualityAudit','qualityCheck','updatedAt','createdAt','imageSyncPending','verificationRetryPending','customImageWidth','customImageHeight']);
 const canonical=(x:unknown):string=>Array.isArray(x)?'['+x.map(canonical).join(',')+']':x&&typeof x==='object'?'{'+Object.keys(x).filter(k=>!ignored.has(k)&&(x as Record<string,unknown>)[k]!==undefined).sort().map(k=>JSON.stringify(k)+':'+canonical((x as Record<string,unknown>)[k])).join(',')+'}':JSON.stringify(x)??'null';
 const text=canonical({question:q,grading:g});let a=0x811c9dc5,b=0x9e3779b9;
 for(let i=0;i<text.length;i++){a=Math.imul(a^text.charCodeAt(i),0x01000193);b=Math.imul(b^text.charCodeAt(i),0x85ebca6b);}
 return `review-v1:${text.length}:${(a>>>0).toString(16)}:${(b>>>0).toString(16)}`;
}
export function isQuestionTeacherReviewed(q:QuestionItem,g?:GradingItem,owner?:string):boolean {
 return !!g&&!!q.teacherReview?.reviewedAt&&!!q.teacherReview.reviewedBy&&(!owner||q.teacherReview.reviewedBy===owner)&&q.teacherReview.signature===questionReviewSignature(q,g);
}
export function pendingTeacherQuestions(questions:QuestionItem[],grading:GradingItem[],owner?:string):QuestionItem[]{
 return questions.filter(q=>!isQuestionTeacherReviewed(q,grading.find(g=>g.questionId===q.id||g.questionOrder===q.order),owner));
}
