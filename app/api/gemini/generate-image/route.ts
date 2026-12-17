/** The AI image generator was retired in stage 4 to avoid mathematical data errors.
 * Deliberately keep a 410 response for cached older clients. */
export const runtime='nodejs';
export async function POST(_request:Request){
  return Response.json({error:'Công cụ tạo ảnh bằng AI đã được loại bỏ. Hình toán học được lấy từ ngân hàng SVG đã thẩm định.',retired:true},{status:410,headers:{'Cache-Control':'no-store'}});
}
