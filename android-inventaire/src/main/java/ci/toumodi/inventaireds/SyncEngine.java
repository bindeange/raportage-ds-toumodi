package ci.toumodi.inventaireds;

import org.json.*;
import java.io.IOException;

/** Each acknowledged stage is persisted before the next request is started. */
public final class SyncEngine {
 public interface Progress {void save(JSONObject progress)throws Exception;}
 private final DistrictTransport transport;
 public SyncEngine(DistrictTransport transport){this.transport=transport;}
 public JSONObject run(JSONObject job,JSONObject progress,JSONObject auth,Progress recorder)throws Exception{
  String token=auth.optString("token");if(token.isEmpty())throw new DistrictTransport.Failure(401,"Autorisez cet appareil pour reprendre l’envoi.");
  if(job.has("receipt")){
   JSONObject receipt=job.getJSONObject("receipt");
   if(!progress.has("receipt")){
    boolean supplier="SUPPLIER_PAYMENT".equals(receipt.optString("kind"));
    JSONObject response=transport.post(supplier?"inventory/billing/supplier-receipts":"inventory/billing/receipts",receipt,token),document=response.optJSONObject("document"),attachment=response.optJSONObject("attachment");
    if(document==null||document.optString("id").isEmpty()||document.optString("number").isEmpty()||(!supplier&&!receipt.getString("id").equals(document.optString("id"))))throw new IOException("Réception du reçu non confirmée.");
    if(supplier){if(attachment==null||!receipt.getString("source_id").equals(attachment.optString("sha256"))||document.optDouble("amount",-1)!=receipt.getDouble("amount")||!receipt.getString("day").equals(document.optString("day")))throw new IOException("Archivage du reçu fournisseur non confirmé.");progress.put("attachment",attachment);}
    progress.put("receipt",document).put("receivedAt",System.currentTimeMillis());recorder.save(progress);
   }return progress;
  }
  JSONObject inventory=new JSONObject(job.getJSONObject("inventory").toString());
  JSONObject resolved=progress.optJSONObject("resolved");if(resolved==null){resolved=new JSONObject();progress.put("resolved",resolved);}
  JSONArray articles=job.optJSONArray("articles");if(articles==null)articles=new JSONArray();
  JSONArray created=progress.optJSONArray("createdArticles");if(created==null){created=new JSONArray();progress.put("createdArticles",created);}
  for(int i=progress.optInt("articleIndex");i<articles.length();i++){
   JSONObject request=articles.getJSONObject(i),article=request.getJSONObject("article");
   JSONObject response=transport.post("inventory/articles/create",new JSONObject().put("article",article),token),product=response.optJSONObject("article");
   if(product==null||product.optString("id").isEmpty())throw new IOException("Création d’article non confirmée.");
   resolved.put(article.getString("id"),product.getString("id"));created.put(new JSONObject().put("key",request.getString("key")).put("article",product));
   progress.put("articleIndex",i+1);recorder.save(progress);
  }
  JSONArray lines=inventory.getJSONArray("lines");for(int i=0;i<lines.length();i++){JSONObject line=lines.getJSONObject(i);String id=line.optString("productId");if(resolved.has(id))line.put("productId",resolved.getString(id));}
  JSONObject catalog=job.optJSONObject("catalog");if(catalog==null)catalog=new JSONObject();
  JSONArray barcodes=catalog.optJSONArray("barcodes"),lots=catalog.optJSONArray("lots");if(barcodes==null)barcodes=new JSONArray();if(lots==null)lots=new JSONArray();
  for(JSONArray array:new JSONArray[]{barcodes,lots})for(int i=0;i<array.length();i++){JSONObject item=array.getJSONObject(i);String id=item.optString("product_id");if(resolved.has(id))item.put("product_id",resolved.getString(id));}
  int count=Math.max(barcodes.length(),lots.length());
  for(int offset=progress.optInt("catalogOffset");offset<count;offset+=500){
   JSONObject response=transport.post("inventory/mobile/catalog/sync",new JSONObject().put("barcodes",slice(barcodes,offset)).put("lots",slice(lots,offset)),token);
   if(response.optJSONArray("conflicts")!=null&&response.getJSONArray("conflicts").length()>0||response.optJSONArray("lot_conflicts")!=null&&response.getJSONArray("lot_conflicts").length()>0)
    throw new DistrictTransport.Failure(409,"Code-barres ou péremption en conflit avec le catalogue du District. Aucun écrasement automatique.");
   progress.put("catalogOffset",offset+500);recorder.save(progress);
  }
  if(count>0&&!progress.has("catalogAccepted")){progress.put("catalogAccepted",catalog);recorder.save(progress);}
  if(!progress.has("inventory")){
   JSONObject response=transport.post("inventory/inventories/sync",new JSONObject().put("inventory",inventory).put("audit",new JSONArray()),token);
   if(!inventory.getString("id").equals(response.optString("inventory_id"))||response.optInt("lines",-1)!=lines.length())throw new IOException("Réception de l’inventaire non confirmée.");
   progress.put("inventory",response).put("receivedAt",System.currentTimeMillis());recorder.save(progress);
  }
  JSONObject reconciliation=job.optJSONObject("reconciliation");
  if(job.optBoolean("requiresReconciliation")&&!progress.has("accountResult")){
   if(reconciliation==null||!"ADMIN".equals(auth.optJSONObject("user")==null?"":auth.getJSONObject("user").optString("role"))){
    progress.put("review","Inventaire reçu ; rapprochement ou versement à confirmer par le District.");recorder.save(progress);return progress;
   }
   JSONObject response=transport.post("inventory/accounts/reconciliation/finalize",reconciliation,token);
   if(!response.optBoolean("finalized"))throw new IOException("Rapprochement non confirmé.");
   progress.put("accountResult",response);recorder.save(progress);
  }
  JSONArray audit=job.optJSONArray("audit");if(audit!=null&&!progress.optBoolean("auditSent")){
   for(int offset=progress.optInt("auditOffset");offset<audit.length();offset+=20){JSONArray batch=slice(audit,offset,20);JSONObject response=transport.post("inventory/audit/sync",new JSONObject().put("events",batch),token);
    JSONArray accepted=response.optJSONArray("accepted");if(accepted==null)throw new IOException("Traçabilité non confirmée.");
    java.util.Set<String> ids=new java.util.HashSet<>();for(int i=0;i<accepted.length();i++)ids.add(accepted.getString(i));for(int i=0;i<batch.length();i++)if(!ids.contains(batch.getJSONObject(i).getString("id")))throw new IOException("Traçabilité incomplète.");
    progress.put("auditOffset",offset+20);recorder.save(progress);
   }JSONArray ids=new JSONArray();for(int i=0;i<audit.length();i++)ids.put(audit.getJSONObject(i).getString("id"));progress.put("auditSent",true).put("auditIds",ids);recorder.save(progress);
  }
  return progress;
 }
 static JSONArray slice(JSONArray array,int offset)throws JSONException{return slice(array,offset,500);}
 static JSONArray slice(JSONArray array,int offset,int limit)throws JSONException{JSONArray out=new JSONArray();for(int i=offset;i<Math.min(offset+limit,array.length());i++)out.put(array.get(i));return out;}
}
