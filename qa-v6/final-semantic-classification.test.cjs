'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
require('./register-ts.cjs');
const {classifyQuestionMathSkill,auditQuestionYccdSkillAlignment}=require('../lib/gdpt2018-yccd.ts');
const objective='Giải quyết được một số vấn đề gắn với việc giải các bài toán có đến hai hoặc ba bước tính liên quan đến tìm phân số của một số.';
test('Final: distributing a fraction of a quantity remains a fraction-of-number problem',()=>{
 for(const count of [44,48,52]){
  const q={id:'frac-seed-'+count,order:9,type:'essay',level:3,topic:'Số và phép tính',subtopic:'Tìm phân số của một số',learningObjective:objective,content:`Câu lạc bộ Khoa học chuẩn bị ${count} gói hạt giống. Các bạn chuyển 3/4 số gói hạt giống cho lớp 4A để trồng cây. Hỏi câu lạc bộ còn bao nhiêu gói hạt giống?`};
  assert.equal(classifyQuestionMathSkill(q),'fraction_of_number');
  const r=auditQuestionYccdSkillAlignment(q,{learningObjective:objective,topic:'Số và phép tính',subtopic:'Tìm phân số của một số'});
  assert.equal(r.isAligned,true,r.reason);
 }
});
test('Final: a bare fraction identification question is not reclassified as a fraction-of-number calculation',()=>{
 const q={id:'frac-concept',order:2,type:'mcq',level:1,content:'Phân số 3/4 có tử số bằng bao nhiêu?',learningObjective:'Nhận biết được khái niệm phân số, tử số và mẫu số.'};
 assert.equal(classifyQuestionMathSkill(q),'fraction_concept');
});
