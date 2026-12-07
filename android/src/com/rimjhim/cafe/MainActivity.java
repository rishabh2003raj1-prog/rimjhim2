package com.rimjhim.cafe;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;

/**
 * Rimjhim Cafe for Android: the cafe web app (always the latest version from the server) in a full-screen
 * window, with the phone's camera, photos, location, PDF / backup saving and sharing, and outside links
 * (WhatsApp, phone calls, UPI apps, maps) opened in their own apps.
 */
public class MainActivity extends Activity {
    static final String HOST = "rimjhim-cafe.rishabh2003raj.workers.dev";
    static final String HOME = "https://" + HOST + "/";
    static final int REQ_FILE = 1, REQ_CAMERA = 2, PERM_CAMERA_SHOT = 10, PERM_CAMERA_LIVE = 11, PERM_LOCATION = 12;

    WebView web;
    ValueCallback<Uri[]> fileCb;
    Uri cameraUri;
    PermissionRequest pendingMedia;
    GeolocationPermissions.Callback geoCb;
    String geoOrigin;
    long lastBack = 0;

    // Lets the page save files it creates (bill PDFs, salary slips, reports, backups): a download link to a
    // blob / data URL is read in the page and handed to the app, which saves it and opens the share sheet.
    static final String DOWNLOAD_HOOK =
        "(function(){if(window.__rjHook)return;window.__rjHook=1;" +
        "function send(b,n){var r=new FileReader();r.onload=function(){var s=String(r.result);RimjhimAndroid.saveFile(n||'file',b.type||'application/octet-stream',s.slice(s.indexOf(',')+1));};r.readAsDataURL(b);}" +
        "function grab(a){fetch(a.href).then(function(x){return x.blob();}).then(function(b){send(b,a.getAttribute('download'));}).catch(function(){});}" +
        "var oc=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.hasAttribute('download')&&/^(blob:|data:)/.test(this.href)){grab(this);return;}return oc.apply(this,arguments);};" +
        "document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[download]'):null;if(a&&/^(blob:|data:)/.test(a.href)){e.preventDefault();grab(a);}},true);" +
        "})();";

    // Back closes a message or an open sheet first, like tapping outside it.
    static final String BACK_JS =
        "(function(){var d=document.getElementById('dlgBg');if(d&&d.classList.contains('on')){var n=d.querySelector('.dlgno')||d.querySelector('#dlgBtns button:last-child');if(n){n.click();return 1;}}" +
        "var pv=document.querySelector('.photoview');if(pv){pv.click();return 1;}" +
        "var b=document.getElementById('sheetBg');if(b&&b.classList.contains('on')){b.dispatchEvent(new MouseEvent('click',{bubbles:true}));return 1;}return 0;})()";

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        web.setBackgroundColor(0xFFF2EFE3);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " RimjhimApp/1.0");

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, true);

        web.addJavascriptInterface(new Bridge(), "RimjhimAndroid");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return openOutside(req.getUrl());
            }
            @Override
            public void onPageStarted(WebView view, String url, Bitmap icon) { view.evaluateJavascript(DOWNLOAD_HOOK, null); }
            @Override
            public void onPageFinished(WebView view, String url) {
                view.evaluateJavascript(DOWNLOAD_HOOK, null);
                CookieManager.getInstance().flush();
            }
            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) {
                    view.loadDataWithBaseURL(null,
                        "<html><body style='font-family:sans-serif;background:#F2EFE3;color:#241A12;text-align:center;padding:60px 24px'>" +
                        "<h2>No internet connection</h2><p>इंटरनेट नहीं है। Check Wi-Fi / mobile data and try again.</p>" +
                        "<p><a href='" + HOME + "' style='display:inline-block;padding:14px 28px;background:#1F5C52;color:#fff;border-radius:12px;text-decoration:none;font-size:18px'>Try again</a></p></body></html>",
                        "text/html", "utf-8", null);
                }
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                boolean image = false;
                for (String t : params.getAcceptTypes()) if (t != null && t.startsWith("image")) image = true;
                if (params.isCaptureEnabled() && image) {
                    if (has(Manifest.permission.CAMERA)) openCamera();
                    else requestPermissions(new String[]{Manifest.permission.CAMERA}, PERM_CAMERA_SHOT);
                    return true;
                }
                try {
                    startActivityForResult(params.createIntent(), REQ_FILE);
                } catch (ActivityNotFoundException e) {
                    fileCb.onReceiveValue(null); fileCb = null;
                    toast("No app found to pick a file.");
                }
                return true;
            }

            @Override
            public void onPermissionRequest(final PermissionRequest req) {
                runOnUiThread(() -> {
                    if (req.getOrigin() == null || !HOST.equals(req.getOrigin().getHost())) { req.deny(); return; }
                    boolean video = false;
                    for (String r : req.getResources()) if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) video = true;
                    if (!video) { req.deny(); return; }
                    if (has(Manifest.permission.CAMERA)) req.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                    else { pendingMedia = req; requestPermissions(new String[]{Manifest.permission.CAMERA}, PERM_CAMERA_LIVE); }
                });
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                if (!origin.contains(HOST)) { cb.invoke(origin, false, false); return; }
                if (has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION)) cb.invoke(origin, true, false);
                else {
                    geoCb = cb; geoOrigin = origin;
                    requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, PERM_LOCATION);
                }
            }
        });

        // A plain link to a file on the internet opens in the browser.
        web.setDownloadListener((url, ua, cd, mime, len) -> {
            if (url.startsWith("blob:") || url.startsWith("data:")) return; // handled by DOWNLOAD_HOOK
            openOutside(Uri.parse(url));
        });

        if (saved != null) web.restoreState(saved);
        else web.loadUrl(HOME);
    }

    boolean has(String perm) { return checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED; }
    void toast(String m) { Toast.makeText(this, m, Toast.LENGTH_LONG).show(); }

    /** Pages of the cafe app stay inside; everything else (WhatsApp, maps, tel:, upi:…) opens in its own app. */
    boolean openOutside(Uri u) {
        String scheme = u.getScheme() == null ? "" : u.getScheme();
        if (("https".equals(scheme) || "http".equals(scheme)) && HOST.equals(u.getHost())) return false;
        if ("about".equals(scheme) || "blob".equals(scheme) || "data".equals(scheme)) return false;
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, u);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            toast("upi".equals(scheme) ? "No UPI app found on this phone." : "No app found to open this.");
        }
        return true;
    }

    void openCamera() {
        try {
            File f = new File(FilesProvider.dir(this), "photo_" + System.currentTimeMillis() + ".jpg");
            cameraUri = FilesProvider.uriFor(f);
            Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            i.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
            i.setClipData(ClipData.newRawUri("photo", cameraUri));
            i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(i, REQ_CAMERA);
        } catch (Exception e) {
            if (fileCb != null) { fileCb.onReceiveValue(null); fileCb = null; }
            toast("Couldn't open the camera.");
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (fileCb == null) return;
        Uri[] result = null;
        if (req == REQ_FILE) result = WebChromeClient.FileChooserParams.parseResult(res, data);
        else if (req == REQ_CAMERA && res == RESULT_OK && cameraUri != null) {
            File f = new File(FilesProvider.dir(this), cameraUri.getLastPathSegment());
            if (f.length() > 0) result = new Uri[]{cameraUri};
        }
        fileCb.onReceiveValue(result);
        fileCb = null;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        boolean ok = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
        if (code == PERM_CAMERA_SHOT) {
            if (ok) openCamera();
            else { if (fileCb != null) { fileCb.onReceiveValue(null); fileCb = null; } toast("Camera permission is needed to take photos."); }
        } else if (code == PERM_CAMERA_LIVE && pendingMedia != null) {
            if (ok) pendingMedia.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE}); else pendingMedia.deny();
            pendingMedia = null;
        } else if (code == PERM_LOCATION && geoCb != null) {
            boolean any = false;
            for (int r : results) if (r == PackageManager.PERMISSION_GRANTED) any = true;
            geoCb.invoke(geoOrigin, any, false);
            geoCb = null;
        }
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript(BACK_JS, v -> {
            if ("1".equals(v)) return;
            if (web.canGoBack()) { web.goBack(); return; }
            long now = System.currentTimeMillis();
            if (now - lastBack < 2000) finish();
            else { lastBack = now; Toast.makeText(this, "Press back again to close", Toast.LENGTH_SHORT).show(); }
        });
    }

    @Override protected void onPause() { super.onPause(); web.onPause(); CookieManager.getInstance().flush(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }

    /** Called from the page: save a file it made and offer to share / open it. */
    class Bridge {
        @JavascriptInterface
        public void saveFile(String name, String mime, String base64) {
            FileOutputStream o = null;
            try {
                String clean = name == null ? "" : name.replaceAll("[^A-Za-z0-9._-]+", "_");
                if (clean.length() == 0) clean = "file";
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                File f = new File(FilesProvider.dir(MainActivity.this), clean);
                o = new FileOutputStream(f);
                o.write(bytes);
                o.close(); o = null;
                runOnUiThread(new ShareTask(FilesProvider.uriFor(f), (mime == null || mime.length() == 0) ? "application/octet-stream" : mime, clean));
            } catch (Exception e) {
                if (o != null) { try { o.close(); } catch (Exception ignored) { } }
                runOnUiThread(new ToastTask("Couldn't save the file."));
            }
        }
    }

    class ShareTask implements Runnable {
        final Uri uri; final String type, label;
        ShareTask(Uri uri, String type, String label) { this.uri = uri; this.type = type; this.label = label; }
        public void run() {
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(type);
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.setClipData(ClipData.newRawUri(label, uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            try { startActivity(Intent.createChooser(send, "Share / save " + label)); }
            catch (ActivityNotFoundException e) { toast("Saved " + label); }
        }
    }

    class ToastTask implements Runnable {
        final String msg;
        ToastTask(String msg) { this.msg = msg; }
        public void run() { toast(msg); }
    }
}
