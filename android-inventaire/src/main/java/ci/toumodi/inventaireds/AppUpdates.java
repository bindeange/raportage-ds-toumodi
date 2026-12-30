package ci.toumodi.inventaireds;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.widget.Toast;

/** Le navigateur garde la connexion administrateur ; aucun secret n'est ajouté au lien. */
final class AppUpdates {
 static final String PAGE="https://raportage-ds-toumodi.onrender.com/inventaire/#mobile";
 static void open(Activity activity){
  try{activity.startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(PAGE)).addCategory(Intent.CATEGORY_BROWSABLE));}
  catch(ActivityNotFoundException failure){Toast.makeText(activity,"Installez un navigateur pour ouvrir le téléchargement administrateur.",Toast.LENGTH_LONG).show();}
 }
}
