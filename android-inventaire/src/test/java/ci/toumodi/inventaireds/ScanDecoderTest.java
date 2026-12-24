package ci.toumodi.inventaireds;

import com.google.zxing.*;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.datamatrix.DataMatrixWriter;
import org.junit.Test;
import java.util.Arrays;
import static org.junit.Assert.*;

public class ScanDecoderTest {
 @Test public void focusedFallbackReadsCenteredMatrixAtDifferentOrientationsAndContrast()throws Exception{
  String text="(01)08902319060763(10)LOT-TEST(17)280430(21)ABC";BitMatrix matrix=new DataMatrixWriter().encode(text,BarcodeFormat.DATA_MATRIX,144,144);ScanDecoder decoder=new ScanDecoder();
  for(int rotation=0;rotation<4;rotation++)for(int contrast=0;contrast<3;contrast++){
   int w=720,h=960,white=contrast==1?15:contrast==2?175:245,black=contrast==1?245:contrast==2?65:15;byte[] frame=new byte[w*h];Arrays.fill(frame,(byte)white);
   for(int y=0;y<144;y++)for(int x=0;x<144;x++){int mx=x,my=y;for(int r=0;r<rotation;r++){int old=mx;mx=143-my;my=old;}frame[(408+y)*w+288+x]=(byte)(matrix.get(mx,my)?black:white);}
   assertEquals(text,decoder.decodeFocused(frame,w,h));
  }
 }
 @Test public void blankAndTruncatedFramesDoNotProduceCodes(){ScanDecoder decoder=new ScanDecoder();byte[] blank=new byte[720*960];Arrays.fill(blank,(byte)255);assertNull(decoder.decodeFocused(blank,720,960));assertNull(decoder.decodeFocused(new byte[2],720,960));}
}
