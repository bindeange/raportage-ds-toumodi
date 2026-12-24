package ci.toumodi.inventaireds;
import com.google.zxing.*;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.datamatrix.DataMatrixWriter;
import java.util.Arrays;

public final class ScanDecoderSmoke {
 static final String CODE="(01)08902319060763(10)EPB6BN5009(17)280430(21)64AVL01873173";
 static void check(boolean ok,String what){if(!ok)throw new AssertionError(what);}
 public static void main(String[] args)throws Exception{
  ScanDecoder decoder=new ScanDecoder();
  BitMatrix matrix=new DataMatrixWriter().encode(CODE,BarcodeFormat.DATA_MATRIX,144,144);
  // Three positions, quarter-turns, inverted and low-contrast camera frames.
  for(int position=0;position<3;position++)for(int rotate=0;rotate<4;rotate++)for(int contrast=0;contrast<3;contrast++){
   int w=720,h=960,left=position==0?288:position==1?168:408,top=408;
   byte[] pixels=new byte[w*h];int white=contrast==1?10:contrast==2?170:245,black=contrast==1?245:contrast==2?65:10;
   Arrays.fill(pixels,(byte)white);
   for(int y=0;y<144;y++)for(int x=0;x<144;x++){
    int mx=x,my=y;for(int turn=0;turn<rotate;turn++){int old=mx;mx=143-my;my=old;}
    pixels[(top+y)*w+left+x]=(byte)(matrix.get(mx,my)?black:white);
   }
   check(CODE.equals(decoder.decode(pixels,w,h)),"matrix position="+position+" rotation="+rotate+" contrast="+contrast);
  }
  byte[] blank=new byte[720*960];Arrays.fill(blank,(byte)255);
  check(decoder.decode(blank,720,960)==null,"blank must not produce a code");
  check(decoder.decode(new byte[2],720,960)==null,"incomplete frame");
  Result gs1=new Result("010890231906076310ABC\u001d17280430",null,null,BarcodeFormat.DATA_MATRIX);
  gs1.putMetadata(ResultMetadataType.SYMBOLOGY_IDENTIFIER,"]d2");
  check(ScanDecoder.text(gs1).equals("]d2010890231906076310ABC\u001d17280430"),"FNC1 and GS preserved");
  System.out.println("DataMatrix: 36 position/rotation/contrast cases, blank frame and GS1 separators verified.");
 }
}
