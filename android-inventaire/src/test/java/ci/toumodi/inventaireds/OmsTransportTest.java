package ci.toumodi.inventaireds;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import java.net.URL;
import java.io.*;
import java.security.cert.Certificate;
import javax.net.ssl.HttpsURLConnection;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class) @Config(sdk=28)
public class OmsTransportTest {
 static class Connection extends HttpsURLConnection {
  int code=200;boolean disconnected;byte[] response="{\"data\":{\"stocktakes\":{\"totalCount\":1}}}".getBytes(java.nio.charset.StandardCharsets.UTF_8);ByteArrayOutputStream sent=new ByteArrayOutputStream();
  Connection()throws Exception{super(new URL(OmsTransport.ENDPOINT));}
  public void connect(){}public void disconnect(){disconnected=true;}public boolean usingProxy(){return false;}
  public String getCipherSuite(){return "test";}public Certificate[] getLocalCertificates(){return null;}public Certificate[] getServerCertificates(){return null;}
  public OutputStream getOutputStream(){return sent;}public InputStream getInputStream(){return new ByteArrayInputStream(response);}public InputStream getErrorStream(){return new ByteArrayInputStream(response);}public int getResponseCode(){return code;}
 }
 static class Transport extends OmsTransport {Connection connection;int calls;Transport()throws Exception{connection=new Connection();}protected HttpsURLConnection connect(){calls++;return connection;}}
 @Test public void fixedHttpsEndpointAndAuthorizedJsonPost()throws Exception{
  Transport transport=new Transport();OmsTransport.Result result=transport.post("{\"query\":\"query($s:String!){stocktakes(storeId:$s){totalCount}}\",\"variables\":{\"s\":\"test\"}}","fixture-token");
  assertEquals("https://ci-web.msupply.org/graphql",transport.connection.getURL().toString());assertEquals("POST",transport.connection.getRequestMethod());assertEquals("Bearer fixture-token",transport.connection.getRequestProperty("Authorization"));assertFalse(transport.connection.getInstanceFollowRedirects());assertEquals(200,result.status);assertTrue(result.body.contains("totalCount"));assertTrue(transport.connection.disconnected);
 }
 @Test public void loginCanRunWithoutStoredTokenAndUnauthorizedStatusReachesJavascript()throws Exception{
  Transport transport=new Transport();transport.connection.code=401;OmsTransport.Result result=transport.post("{\"query\":\"query{authToken(username: $u,password: $p){__typename}}\"}","");assertEquals(401,result.status);assertNull(transport.connection.getRequestProperty("Authorization"));
 }
 @Test public void redirectsAndOversizedResponsesAreRefused()throws Exception{
  Transport redirect=new Transport();redirect.connection.code=302;assertThrows(IOException.class,()->redirect.post("{\"query\":\"query{me}\"}","fixture"));assertTrue(redirect.connection.disconnected);
  Transport large=new Transport();large.connection.response=new byte[OmsTransport.LIMIT+1];assertThrows(IOException.class,()->large.post("{\"query\":\"query{me}\"}","fixture"));assertTrue(large.connection.disconnected);
 }
 @Test public void invalidCredentialsOrPayloadMakeNoNetworkRequest()throws Exception{
  Transport transport=new Transport();assertThrows(IOException.class,()->transport.post("{\"query\":\"query{me}\"}","bad\nheader"));assertEquals(0,transport.calls);
  assertThrows(IOException.class,()->transport.post("{}",""));assertEquals(0,transport.calls);
 }
}
