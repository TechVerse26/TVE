package androidx.appcompat.app;
import androidx.activity.OnBackPressedDispatcher;
import androidx.lifecycle.LifecycleOwner;
/** Shape of AppCompatActivity (appcompat 1.7 -> FragmentActivity -> ComponentActivity -> Activity). Lifecycle methods keep the framework's visibility. */
public class AppCompatActivity extends android.app.Activity implements LifecycleOwner {
    public AppCompatActivity() {}
    public final OnBackPressedDispatcher getOnBackPressedDispatcher() { throw new RuntimeException("stub"); }
}
