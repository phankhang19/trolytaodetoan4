import React from 'react';
import type {QuestionItem} from '@/lib/types';
import {questionDataTable,presentQuestionSvg} from '@/lib/visual-presentation';
import {sanitizeSvgMarkup} from '@/lib/exam-rules';
export function QuestionVisual({question:q,font,size}:{question:QuestionItem;font?:string;size?:number}){
 const table=questionDataTable(q);
 if(table)return <table className="question-data-table"><caption>{table.title}</caption><thead><tr><th scope="col">Dữ kiện</th><th scope="col">Giá trị</th></tr></thead><tbody>{table.rows.map(([label,value],i)=><tr key={i}><th scope="row">{label}</th><td>{value}</td></tr>)}</tbody></table>;
 const svg=q.svgDiagram?.svgMarkup||q.diagramSvg;if(!svg)return null;
 return <figure className="question-figure" role="img" aria-label={q.svgDiagram?.altText||`Hình vẽ câu ${q.order}`} dangerouslySetInnerHTML={{__html:presentQuestionSvg(sanitizeSvgMarkup(svg),font,size)}}/>;
}
