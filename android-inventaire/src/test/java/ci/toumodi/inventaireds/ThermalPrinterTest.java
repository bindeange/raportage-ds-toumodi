package ci.toumodi.inventaireds;
import org.junit.Test;
import static org.junit.Assert.*;
import java.nio.charset.StandardCharsets;
public class ThermalPrinterTest {
 @Test public void stripsPrinterControlSequencesAndWrapsText()throws Exception{
  byte[] bytes=ThermalPrinter.encode("Reçu\u001b\u0000 client\nABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",32);
  assertEquals(27,bytes[0]);assertEquals(64,bytes[1]);for(int i=2;i<bytes.length;i++)assertTrue(bytes[i]==10||bytes[i]>=32&&bytes[i]<=126);
  String text=new String(bytes,2,bytes.length-2,StandardCharsets.US_ASCII);assertTrue(text.startsWith("Recu"));for(String line:text.split("\n"))assertTrue(line.length()<=32);
 }
}
