package com.cullary.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CallServicePlugin.class);
        registerPlugin(UpdaterPlugin.class);
        super.onCreate(savedInstanceState);
    }

    // la WebView non va messa in pausa quando l'app passa in secondo piano: la chiamata deve continuare
    @Override
    public void onPause() {
        super.onPause();
        if (CallService.running && bridge != null) bridge.getWebView().onResume();
    }
}
