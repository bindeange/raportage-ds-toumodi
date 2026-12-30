package ci.toumodi.inventaireds;

import android.app.Activity;
import android.content.Intent;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

@RunWith(RobolectricTestRunner.class) @Config(sdk=28)
public class AppUpdatesTest {
 @Test public void opensOnlyTheDistrictAdminPageWithoutCredentials(){
  Activity activity=Robolectric.buildActivity(Activity.class).setup().get();
  AppUpdates.open(activity);
  Intent intent=shadowOf(activity).getNextStartedActivity();
  assertEquals(Intent.ACTION_VIEW,intent.getAction());
  assertTrue(intent.hasCategory(Intent.CATEGORY_BROWSABLE));
  assertEquals("https://raportage-ds-toumodi.onrender.com/inventaire/#mobile",intent.getDataString());
  assertNull(intent.getData().getQuery());
  assertNull(intent.getExtras());
 }
}
