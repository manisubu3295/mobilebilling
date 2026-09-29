package com.aadhirai.billing;

import android.os.Bundle;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AlertDialog;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativePrintPlugin.class);
        super.onCreate(savedInstanceState);

        // The phone's back key: without this it closed the whole app from any
        // screen. The web app answers window.__appBack() first —
        //   "handled" → it closed the print preview / menu itself,
        //   "home"    → already on the home screen, so offer to exit,
        //   ""        → an ordinary page: go back (or home if there's no history),
        //   null      → no app shell loaded (e.g. login): go back or offer to exit.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    confirmExit();
                    return;
                }
                webView.evaluateJavascript("(window.__appBack ? window.__appBack() : null)", result -> {
                    if ("\"handled\"".equals(result)) return;
                    if ("\"home\"".equals(result)) {
                        confirmExit();
                    } else if (webView.canGoBack()) {
                        webView.goBack();
                    } else if ("\"\"".equals(result)) {
                        webView.evaluateJavascript("window.__appHome && window.__appHome()", null);
                    } else {
                        confirmExit();
                    }
                });
            }
        });
    }

    private void confirmExit() {
        new AlertDialog.Builder(this)
            .setMessage("Exit Aadhirai Billing?")
            .setPositiveButton("Exit", (dialog, which) -> finish())
            .setNegativeButton("Stay", null)
            .show();
    }
}
