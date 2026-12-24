package ci.toumodi.inventaireds;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.room.*;
import java.util.List;

@Database(entities={LocalDatabase.Record.class,LocalDatabase.Job.class},version=1,exportSchema=true)
public abstract class LocalDatabase extends RoomDatabase {
 @Entity(tableName="records",indices={@Index("section"),@Index(value={"section","owner"}),@Index(value={"section","program","label"})})
 public static class Record {
  @PrimaryKey @NonNull public String id="";
  @NonNull public String section="",json="",owner="",program="",label="";
  public long updated;
 }
 @Entity(tableName="sync_jobs",indices={@Index(value={"owner","status"}),@Index("updated")})
 public static class Job {
  @PrimaryKey @NonNull public String id="";
  @NonNull public String owner="",fingerprint="",status="QUEUED",payload="{}",progress="{}",error="";
  public int attempts;
  public long updated,received;
 }
 @Dao public interface Queries {
  @Query("SELECT * FROM records") List<Record> records();
  @Query("SELECT * FROM records WHERE section='meta' LIMIT 1") Record metadata();
  @Insert(onConflict=OnConflictStrategy.REPLACE) void put(Record record);
  @Query("DELETE FROM records WHERE id=:id") void remove(String id);
  @Query("SELECT * FROM sync_jobs WHERE id=:id") Job job(String id);
  @Query("SELECT * FROM sync_jobs WHERE owner=:owner ORDER BY updated DESC") List<Job> jobs(String owner);
  @Query("SELECT * FROM sync_jobs WHERE status IN ('QUEUED','RETRY','SENDING') ORDER BY updated LIMIT 1") Job next();
  @Insert(onConflict=OnConflictStrategy.REPLACE) void putJob(Job job);
  @Query("UPDATE sync_jobs SET status=:status,progress=:progress,error=:error,attempts=:attempts,updated=:updated,received=:received WHERE id=:id AND fingerprint=:fingerprint") int updateJob(String id,String fingerprint,String status,String progress,String error,int attempts,long updated,long received);
  @Query("DELETE FROM sync_jobs WHERE owner=:owner AND status='RECEIVED' AND updated<:before") void prune(String owner,long before);
 }
 public abstract Queries queries();
 private static volatile LocalDatabase instance;
 public static LocalDatabase open(Context context) {
  if(instance==null)synchronized(LocalDatabase.class){if(instance==null)instance=Room.databaseBuilder(context.getApplicationContext(),LocalDatabase.class,"inventory-v5.db").build();}
  return instance;
 }
 static synchronized void closeInstance(){if(instance!=null){instance.close();instance=null;}}
}
