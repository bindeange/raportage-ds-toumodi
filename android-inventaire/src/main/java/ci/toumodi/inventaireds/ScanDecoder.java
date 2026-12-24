package ci.toumodi.inventaireds;

import com.google.zxing.*;
import com.google.zxing.common.*;
import java.util.*;

/** Shared, Android-independent decoder for camera luminance frames. */
public final class ScanDecoder {
 private final MultiFormatReader reader=new MultiFormatReader();
 public String decodeFocused(byte[] data,int width,int height){
  if(width<1||height<1||(long)width*height>data.length)return null;
  com.google.zxing.datamatrix.DataMatrixReader matrix=new com.google.zxing.datamatrix.DataMatrixReader();
  LuminanceSource source=new PlanarYUVLuminanceSource(data,width,height,0,0,width,height,false);
  for(int percent:new int[]{65,100}){
   int side=Math.max(1,Math.min(width,height)*percent/100);LuminanceSource area=percent==100?source:source.crop((width-side)/2,(height-side)/2,side,side);
   for(int pass=0;pass<2;pass++)try{return text(matrix.decode(new BinaryBitmap(new HybridBinarizer(pass==0?area:area.invert()))));}catch(ReaderException ignored){}finally{matrix.reset();}
  }return null;
 }
 public ScanDecoder(){
  Map<DecodeHintType,Object> hints=new EnumMap<>(DecodeHintType.class);
  hints.put(DecodeHintType.TRY_HARDER,Boolean.TRUE);
  hints.put(DecodeHintType.POSSIBLE_FORMATS,Arrays.asList(BarcodeFormat.DATA_MATRIX,BarcodeFormat.QR_CODE,BarcodeFormat.EAN_13,BarcodeFormat.EAN_8,BarcodeFormat.UPC_A,BarcodeFormat.UPC_E,BarcodeFormat.CODE_128,BarcodeFormat.CODE_39,BarcodeFormat.ITF));
  reader.setHints(hints);
 }
 public static String text(Result result){
  String value=result.getText();
  Map<ResultMetadataType,Object> meta=result.getResultMetadata();
  Object sym=meta==null?null:meta.get(ResultMetadataType.SYMBOLOGY_IDENTIFIER);
  return result.getBarcodeFormat()==BarcodeFormat.DATA_MATRIX&&"]d2".equals(sym)&&!value.startsWith("]d2")?"]d2"+value:value;
 }
 private String read(LuminanceSource source){
  for(int pass=0;pass<4;pass++){
   LuminanceSource image=pass%2==1?source.invert():source;
   try{return text(reader.decodeWithState(new BinaryBitmap(pass<2?new HybridBinarizer(image):new GlobalHistogramBinarizer(image))));}
   catch(ReaderException ignored){}finally{reader.reset();}
  }
  return null;
 }
 public String decode(byte[] data,int width,int height){
  if(width<1||height<1||(long)width*height>data.length)return null;
  LuminanceSource source=new PlanarYUVLuminanceSource(data,width,height,0,0,width,height,false);
  // Tight crops isolate the matrix from the printed lot/expiry text beside it.
  // They also change the local threshold on low-contrast pharmaceutical boxes.
  for(int percent:new int[]{65,40,100,25,85}){
   LuminanceSource area=source;
   if(percent!=100){int side=Math.max(1,Math.min(width,height)*percent/100);area=source.crop((width-side)/2,(height-side)/2,side,side);}
   String result=read(area);if(result!=null)return result;
  }
  // Overlapping windows also find an off-centre matrix without including the
  // adjacent human-readable text in the detector's white rectangle.
  int side=Math.max(1,Math.min(width,height)*40/100);
  for(int y:new int[]{3,2,4})for(int x:new int[]{2,4,3}){
   if(x==3&&y==3)continue;
   int left=Math.max(0,Math.min(width-side,width*x/6-side/2));
   int top=Math.max(0,Math.min(height-side,height*y/6-side/2));
   String result=read(source.crop(left,top,side,side));if(result!=null)return result;
  }
  // CODE_128 and some matrix orientations require a quarter-turn of raw pixels.
  byte[] rotated=new byte[width*height];
  for(int y=0;y<height;y++)for(int x=0;x<width;x++)rotated[x*height+height-y-1]=data[y*width+x];
  return read(new PlanarYUVLuminanceSource(rotated,height,width,0,0,height,width,false));
 }
}
