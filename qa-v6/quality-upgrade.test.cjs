const {test}=require('node:test');
const assert=require('node:assert/strict');
const {advanceConversationStep,analyzeTeacherSetupIntent,ensureFullExamConfig}=require('../lib/conversation-machine.ts');
const {summarizeExamCoverage}=require('../lib/exam-quality-summary.ts');
const config=()=>ensureFullExamConfig({semester:'HK1',examType:'mid_term',mcqCount:6,essayCount:4,selectedLessonIds:[1,2,3],collectedFields:{exam_type:true,learning_scope:true,duration:true,question_count:true,format:true,level_distribution:true,additional_requirements:true},approvedMatrixHash:'test',approvedMatrixVersion:1});

test('Image and real-world quotas are not changes to total question count',()=>{
 const c=config(),text='Thêm 2 câu có hình ảnh và 3 câu thực tế';
 assert.equal(analyzeTeacherSetupIntent(text,'exam_completed',c).intent,'update_config');
 const next=advanceConversationStep(text,'exam_completed',c);assert.equal(next.updatedConfig.mcqCount,6);assert.equal(next.updatedConfig.essayCount,4);assert.equal(next.updatedConfig.additionalRequirements,text);assert.equal(next.updatedConfig.approvedMatrixHash,undefined);
 assert.equal(analyzeTeacherSetupIntent('Thêm 2 câu trắc nghiệm','exam_completed',c).intent,'major_matrix_change');
});
test('New session keeps newly supplied fields but never inherits the previous approval or scope',()=>{
 const next=advanceConversationStep('Tạo đề mới cuối học kì II, 45 phút, 10 câu, 6 TN và 4 TL','exam_completed',config());
 assert.ok(next.startNewExamRequested);assert.equal(next.updatedConfig.semester,'HK2');assert.equal(next.updatedConfig.examType,'final_term');assert.equal(next.updatedConfig.durationMinutes,45);assert.equal(next.updatedConfig.endLessonId,73);assert.equal(next.updatedConfig.selectedLessonIds,undefined);assert.equal(next.updatedConfig.approvedMatrixHash,undefined);assert.equal(next.nextStep,'learning_scope');
});
test('A changed range clears stale lesson IDs; a greeting preserves the existing approval',()=>{
 const next=advanceConversationStep('Phạm vi từ bài 10 đến bài 17','exam_completed',config());assert.equal(next.updatedConfig.startLessonId,10);assert.equal(next.updatedConfig.endLessonId,17);assert.equal(next.updatedConfig.selectedLessonIds,undefined);
 const greeting=advanceConversationStep('Xin chào','exam_completed',config());assert.equal(greeting.updatedConfig.approvedMatrixHash,'test');assert.equal(greeting.nextStep,'exam_completed');
});
test('Preference parser separates quotas, negation, and requested equivalent codes',async()=>{
 const {parseSupportedPreferences}=await import('../server-bank/v6/app-bridge.mjs');const c={mcqCount:6,essayCount:4};const parse=additionalRequirements=>parseSupportedPreferences({...c,additionalRequirements}).request;
 assert.deepEqual(parse('Them 2 cau co hinh anh va 3 cau thuc te'),{minVisualQuestions:2,minRealWorldQuestions:3});
 assert.deepEqual(parse('Thêm 2 câu có hình ảnh và câu thực tế'),{minVisualQuestions:2,minRealWorldQuestions:3});
 assert.deepEqual(parse('Không có hình ảnh và ưu tiên bài toán thực tế'),{minRealWorldQuestions:3,filters:{requiresVisual:false}});
 assert.throws(()=>parse('Thêm 2 câu có hình ảnh và không có hình ảnh'));
 assert.equal(parse('Tạo 3 mã đề').codeCount,3);
});
test('Coverage summary reports the selected code and does not invent metadata for imported items',()=>{
 const qs=[{id:'a',matrixSlotId:'a',v6BankFingerprint:'x',v6KnowledgeFacet:'fraction.compare',score:1,type:'mcq',section:'TN'},{id:'b',matrixSlotId:'b',v6BankFingerprint:'y',v6KnowledgeFacet:'measurement',score:2,type:'essay',section:'TL',diagramSvg:'<svg/>'},{id:'c',score:7,type:'essay'}];
 const slots=[{slotId:'a',assessmentSkill:'frac.compare'},{slotId:'b',assessmentSkill:'measure.mass'}];const s=summarizeExamCoverage(qs,slots);
 assert.equal(s.totalPoints,10);assert.equal(s.images,1);assert.equal(s.skillMetadataCount,2);assert.equal(s.distinctKnownSkills,2);assert.deepEqual(s.groups.map(g=>[g.key,g.points,g.written]),[['fraction',1,0],['measurement',2,1],['unknown',7,1]]);
});
