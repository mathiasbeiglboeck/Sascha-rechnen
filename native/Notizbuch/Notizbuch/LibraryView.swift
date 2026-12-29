import PencilKit
import SwiftUI
import UniformTypeIdentifiers

/// Startseite: alle Notizbücher und PDFs als Karten, das zuletzt bearbeitete zuerst
struct LibraryView: View {
    @EnvironmentObject private var store: DocumentStore
    @EnvironmentObject private var sync: SyncEngine
    /// Offene Dokumente: Antippen öffnet in einem neuen Tab
    @EnvironmentObject private var tabs: TabsModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var showSettings = false
    /// Lernwörter üben (für Sascha)
    @State private var showLernen = false
    @State private var importing = false
    @State private var renaming: NoteDocument?
    @State private var newTitle = ""
    /// Gerade gelöscht, noch rückgängig zu machen: ein Dokument oder ein ganzer Ordner samt Dokumenten. Schon
    /// unsichtbar, endgültig weg erst nach ein paar Sekunden (Wunsch 3.12.: Löschen ohne Nachfrage, dafür kurz
    /// „Rückgängig“; Wunsch 10.12.: auch Ordner)
    @State private var deleting: PendingDelete?
    @State private var deleteTimer: Task<Void, Never>?
    @State private var importError: String?
    /// So viele importierte Markdown-Dateien werden gerade auf Seiten gesetzt
    @State private var typesetting = 0
    /// Geöffneter Ordner (nil = oberste Ebene)
    @State private var currentFolder: String?
    /// Name für einen neuen Ordner; `moving` ist dann das Dokument, das gleich hinein soll, `copying` eines, von dem
    /// eine Kopie hinein soll
    @State private var askingFolderName = false
    @State private var folderName = ""
    @State private var moving: NoteDocument?
    @State private var copying: NoteDocument?
    @State private var renamingFolder: String?
    /// Einrichtungslink, der erst nach Bestätigung gilt
    @State private var pendingSetup: SetupLink?
    /// Angelegte, aber noch leere Ordner (nur auf diesem Gerät; mit dem ersten Dokument gelten sie überall)
    @AppStorage("emptyFolders") private var emptyFoldersRaw = ""
    /// Die Ordner als Kacheln statt als Liste (Wunsch 29.12.: die Liste ist der Standard; je Gerät gemerkt)
    @AppStorage("foldersAsTiles") private var foldersAsTiles = false
    /// Name einer neuen LaTeX-Datei im geöffneten iCloud-Projekt
    @State private var askingTexName = false
    @State private var texName = ""
    /// Walters App (Wunsch 15.12.): ein neues LaTeX-Dokument aus Fotos von Papierzetteln. Erst der Name, dann der
    /// Scanner (mit `photoLibrary` die Fotos der Mediathek); Claude schreibt es am Mac
    @State private var askingPhotoTexName = false
    @State private var photoTexName = ""
    @State private var photoLibrary = false
    /// Die Fotos gehen gerade hinauf
    @State private var sendingPhotos = false
    /// Fotos, die nicht hinaufgingen: „Try Again“ schickt sie noch einmal, ohne neue Fotos
    @State private var unsentPhotos: UnsentPhotos?
    /// So viele Foto-Dokumente (PhotoPDF, Wunsch 28.12.) werden gerade aus Fotos gemacht
    @State private var preparingPhotos = 0
    /// Ordner, dessen „Share with …“ offen ist
    @State private var sharing: String?
    /// Kurzer Hinweis unten (verschwindet nach ein paar Sekunden), etwa nach einem Auftrag an den Mac
    @State private var notice: String?
    @State private var noticeTask: Task<Void, Never>?

    var body: some View {
        NavigationStack {
            overview
            // PDFs und Markdown, die aus einer anderen App (Dateien, Mail, AirDrop …) mit „Notizbuch“ geöffnet werden
            .onOpenURL { handleOpenURL($0) }
            .fullScreenCover(isPresented: $showLernen) {
                LernView(sync: sync)
            }
            .fullScreenCover(isPresented: $tabs.editorShown, onDismiss: { store.reload() }) {
                EditorView(tabs: tabs, tools: tabs.tools).environmentObject(store).environmentObject(sync)
            }
            .alert("Rename", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
                TextField("Title", text: $newTitle)
                Button("Cancel", role: .cancel) {}
                Button("OK") {
                    if let doc = renaming {
                        store.rename(doc, to: newTitle)
                        Task { await sync.syncLibrary() }
                    }
                }
            }
            .overlay(alignment: .bottom) {
                if let pending = deleting {
                    HStack(spacing: 16) {
                        Text(pending.message)
                            .lineLimit(pending.folder == nil ? 1 : 2)
                            .truncationMode(.middle)
                        Button("Undo") { undoDelete() }
                            .fontWeight(.semibold)
                    }
                    .font(.subheadline)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 12)
                    .background(.regularMaterial, in: Capsule())
                    .shadow(radius: 6, y: 2)
                    .padding(.bottom, bottomMessageSpace)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                } else if let notice {
                    Text(notice)
                        .font(.subheadline)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 18)
                        .padding(.vertical, 12)
                        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18))
                        .shadow(radius: 6, y: 2)
                        .padding(.horizontal, 24)
                        .padding(.bottom, bottomMessageSpace)
                        .onTapGesture { self.notice = nil }
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .animation(.easeOut(duration: 0.2), value: deleting?.id)
            .animation(.easeOut(duration: 0.2), value: notice)
            .alert("New Folder", isPresented: $askingFolderName) {
                TextField("Name", text: $folderName)
                Button("Cancel", role: .cancel) {
                    moving = nil
                    copying = nil
                }
                if Edition.isWalter {
                    // Walters App: jeder Ordner ist ein Projekt am Mac (sein Claude, seine LaTeX-Dateien)
                    Button("Create") { createFolder(folderName, icloud: sync.isConfigured) }
                } else {
                    Button("Create") { createFolder(folderName) }
                    // Wunsch 5.12.: eine eigene Ordnerart mit Ordner in iCloud Drive und eigenem Claude am Mac
                    if sync.isConfigured {
                        Button("Create iCloud Project") { createFolder(folderName, icloud: true) }
                    }
                }
            } message: {
                if Edition.isWalter {
                    Text("The folder is created on the Mac, with its own Claude. All LaTeX files in it show up here.")
                } else if sync.isConfigured {
                    Text("An iCloud project also gets a folder in iCloud Drive › Claude icloud › Notizbuch and its own "
                         + "Claude on the Mac. All LaTeX files in it show up here.")
                }
            }
            .alert("Rename Folder", isPresented: Binding(get: { renamingFolder != nil }, set: { if !$0 { renamingFolder = nil } })) {
                TextField("Name", text: $folderName)
                Button("Cancel", role: .cancel) {}
                Button("OK") { if let old = renamingFolder { renameFolder(old, to: folderName) } }
            } message: {
                // Geteilt wird ein Ordner unter seinem Namen: Nach dem Umbenennen ist er nicht mehr geteilt
                if let old = renamingFolder, let names = store.share(old)?.mit, !names.isEmpty {
                    Text("This folder is shared with \(names.joined(separator: ", ")). After renaming, share it again.")
                } else if let old = renamingFolder, store.share(old)?.von != nil {
                    Text("Only the owner can rename a shared folder.")
                }
            }
            .alert("New LaTeX Document", isPresented: $askingTexName) {
                TextField("Name", text: $texName)
                Button("Cancel", role: .cancel) {}
                Button("Create") { createTex(texName) }
            } message: {
                Text("The Mac creates the .tex file from the template in the iCloud folder and typesets it. "
                     + "It shows up here a few seconds later.")
            }
            .alert("New LaTeX Document from Photos", isPresented: $askingPhotoTexName) {
                TextField("Name", text: $photoTexName)
                Button("Cancel", role: .cancel) {}
                Button(photoLibrary ? "Choose Photos" : "Take Photos") { takePhotosForTex() }
            } message: {
                Text("Photograph your paper notes, one sheet after the other, then tap Save. Claude writes a LaTeX "
                     + "document from them. It shows up here right away; the text follows a few minutes later.")
            }
            .alert("Photos Not Sent", isPresented: Binding(get: { unsentPhotos != nil && !sendingPhotos },
                                                         set: { if !$0 { unsentPhotos = nil } })) {
                Button("Cancel", role: .cancel) { unsentPhotos = nil }
                Button("Try Again") {
                    if let unsent = unsentPhotos { sendPhotosForTex(unsent.photos, folder: unsent.folder, name: unsent.name) }
                }
            } message: {
                Text(unsentPhotos?.error ?? "")
            }
            .overlay { progressOverlay }
            .alert("Could Not Import",
                   isPresented: Binding(get: { importError != nil }, set: { if !$0 { importError = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(importError ?? "")
            }
            .alert(pendingSetup?.title ?? "",
                   isPresented: Binding(get: { pendingSetup != nil }, set: { if !$0 { pendingSetup = nil } }),
                   presenting: pendingSetup) { setup in
                Button("Cancel", role: .cancel) {}
                Button("Apply") {
                    if let server = setup.server { sync.serverURL = server }
                    if let key = setup.key { sync.key = key }
                    // Erst wenn die Meldung weg ist, sonst erscheinen die Einstellungen nicht
                    DispatchQueue.main.async { showSettings = true }
                }
            } message: { setup in
                Text(setup.message)
            }
        }
    }

    /// Ordner und Dokumente der Übersicht (oder des offenen Ordners) in ihrer Bildlaufansicht. Ein eigener Ausdruck wie
    /// `overview`, sonst wird es dem Typprüfer zu viel
    private var overviewGrid: some View {
        ScrollView {
            overviewItems
            if sync.isConfigured {
                Text(syncLine)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.bottom, 24)
            }
        }
    }

    /// Oben am Raster der Karten. In einem offenen Ordner steht nur das Raster, also ist es dort ganz oben (siehe
    /// `scrollAfterFolderChange`)
    private static let topAnchor = "library-top"

    /// Oben an der Ordnerliste (oberste Ebene in der Listenansicht, siehe `scrollAfterLayoutToggle`)
    private static let listAnchor = "library-list"

    /// Umschalten Liste/Kacheln: ganz nach oben. Sonst blieb die alte Stelle stehen (RC-Runde 29.12.: Kacheln, einen
    /// Ordner öffnen, „All“, dann Liste → die Liste stand ~300 pt zu tief, temp bis „Geteilt“ außer Sicht). Wie beim
    /// Öffnen erst nach dem Austausch
    private func scrollAfterLayoutToggle(_ proxy: ScrollViewProxy) {
        guard currentFolder == nil else { return }   // in einem Ordner sind es immer Kacheln
        let target = showsFolderList && !folders.isEmpty ? Self.listAnchor : Self.topAnchor
        DispatchQueue.main.async { proxy.scrollTo(target, anchor: .top) }
    }

    /// Fehler 28.12. (iPad Pro, App 398): „Stochastik lehramt latex“ wirkte leer, auch nach einem Neustart der App, obwohl
    /// alle drei Dokumente richtig am Gerät lagen. Vermutete Ursache: Ein Ordner öffnet sich in derselben Bildlaufansicht
    /// wie die Übersicht. Ist die weit nach unten gerollt (der Ordner steht in der langen Liste weit unten), bleibt sie
    /// dort, wenn der Inhalt auf ein paar Karten schrumpft (bekannt von Lazy-Stacks), und die Karten liegen oben außer
    /// Sicht, bis man wischt. Darum beim Öffnen eines Ordners nach ganz oben, beim Zurück zur Zeile (oder Karte) des
    /// Ordners, aus dem man kommt. Erst nach dem Austausch der Karten, sonst gilt noch die alte Höhe
    private func scrollAfterFolderChange(_ proxy: ScrollViewProxy, from old: String?, to new: String?) {
        DispatchQueue.main.async {
            if new != nil {
                proxy.scrollTo(Self.topAnchor, anchor: .top)
            } else if let old {
                proxy.scrollTo(old, anchor: .center)
            }
        }
    }

    /// Die Übersicht: Ordner und Dokumente mit Leiste, Abgleich und Einstellungen. Ein eigener Ausdruck, denn alles in
    /// einem body war dem Typprüfer zu viel („unable to type-check this expression in reasonable time“, Build 342)
    private var overview: some View {
        ScrollViewReader { proxy in
            overviewGrid
                .onChange(of: currentFolder) { old, new in scrollAfterFolderChange(proxy, from: old, to: new) }
                .onChange(of: foldersAsTiles) { scrollAfterLayoutToggle(proxy) }
        }
        .refreshable { await sync.syncLibrary() }
        // Bibliothek alle 20 Sekunden abgleichen, auch während ein Dokument offen ist
        // (sonst erfährt das andere Gerät erst nach dem Schließen von einem neuen Dokument)
        .task {
            while !Task.isCancelled {
                let before = sync.lastSync
                await sync.syncLibrary()
                // Fragen an Claude, die noch hinauf müssen (auch aus geschlossenen Dokumenten); war das Gerät
                // offline und der Abgleich klappte eben, gleich
                sync.asks.flushAll(online: sync.lastSync != before)
                // Den temp-Ordner erst nach einem gelungenen Abgleich aufräumen, also auf dem Stand des Servers.
                // Sonst löschte ein lange nicht geöffnetes Gerät von seinem alten Stand aus Dokumente, die ein
                // anderes inzwischen behalten (verschoben) oder beschrieben hat, und mit ihm überall. Dokumente mit
                // noch nicht geholten Strichen bleiben ebenso stehen
                if !sync.isConfigured || sync.lastSync != before {
                    let purged = store.purgeTemp(keeping: Set(tabs.ids).union(sync.unfetched))
                    for doc in purged { sync.noteDeleted(doc.id, unchangedSince: doc.modified) }
                    if !purged.isEmpty { await sync.syncLibrary() }
                }
                try? await Task.sleep(for: .seconds(20))
            }
        }
        // Eine Meldung aus dem Abgleich, etwa ein abgelehntes Löschen eines Projekt-Ordners
        .onChange(of: sync.libraryNotice) { _, text in
            guard let text else { return }
            #if DEBUG
            NSLog("Bibliothek-Debug: Meldung %@", text)
            #endif
            show(text, seconds: 8)
            sync.libraryNotice = nil
        }
        .onChange(of: scenePhase) { _, phase in
            // Im Hintergrund wird nicht mehr rückgängig gemacht: jetzt endgültig löschen
            if phase != .active { commitDelete() }
            if phase == .active {
                Task {
                    let before = sync.lastSync
                    await sync.syncLibrary()
                    sync.asks.flushAll(online: sync.lastSync != before)
                }
            }
        }
        .sheet(isPresented: $showSettings) {
            SyncSettingsView().environmentObject(sync).environmentObject(store)
        }
        .sheet(isPresented: Binding(get: { sharing != nil }, set: { if !$0 { sharing = nil } })) {
            ShareFolderView(folder: sharing ?? "").environmentObject(sync)
        }
        .background(Color(red: 0.95, green: 0.95, blue: 0.93))
        // Zurück zu den offenen Tabs, ohne ein weiteres Dokument zu öffnen
        .safeAreaInset(edge: .bottom) {
            if !tabs.ids.isEmpty {
                Button { tabs.showEditor() } label: {
                    Label(openTabsLabel, systemImage: "square.on.square")
                        .font(.subheadline.weight(.medium))
                        .lineLimit(1)
                        // Zu lang (kleines iPhone): Mitte kürzen, damit die Uhrzeit am Ende sichtbar bleibt
                        .truncationMode(.middle)
                        .padding(.horizontal, 16).padding(.vertical, 10)
                        .background(.regularMaterial, in: Capsule())
                        .shadow(color: .black.opacity(0.08), radius: 6, y: 2)
                }
                .tint(.primary)
                .padding(.horizontal, 24)
                .padding(.bottom, 8)
            }
        }
        .overlay {
            if visibleDocs.isEmpty && (currentFolder != nil || folders.isEmpty) {
                ContentUnavailableView(currentFolder == nil ? "Nothing Here Yet" : "This Folder Is Empty",
                                       systemImage: "square.and.pencil", description: Text(emptyHint))
            }
        }
        .navigationTitle(currentFolder ?? Edition.appName)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                if currentFolder != nil {
                    Button { currentFolder = nil } label: { Label("All", systemImage: "chevron.left") }
                } else {
                    Button { showSettings = true } label: { Label("Sync", systemImage: "gearshape") }
                }
            }
            ToolbarItem(placement: .topBarLeading) {
                // Nur am iPad (dort schreibt Sascha mit dem Stift), nicht in Walters App
                if currentFolder == nil && UIDevice.current.userInterfaceIdiom == .pad && !Edition.isWalter {
                    Button { showLernen = true } label: { Label("Lernwörter üben", systemImage: "character.book.closed") }
                }
            }
            ToolbarItem(placement: .topBarLeading) {
                // Wunsch 29.12.: Ordner als Liste (Standard) oder als Kacheln; das Zeichen zeigt, wohin es umschaltet
                if currentFolder == nil {
                    Button {
                        withAnimation(.easeOut(duration: 0.2)) { foldersAsTiles.toggle() }
                    } label: {
                        Label(foldersAsTiles ? "Show Folders as List" : "Show Folders as Tiles",
                              systemImage: foldersAsTiles ? "list.bullet" : "square.grid.2x2")
                    }
                }
            }
            ToolbarItemGroup(placement: .primaryAction) {
                if currentFolder == nil {
                    Button {
                        // Walters App: jeder Ordner ist ein Projekt am Mac, und das geht nur verbunden. Ohne Verbindung
                        // entstünde ein gewöhnlicher Ordner ohne „New LaTeX Document“ (Mathias' Test am 6.12.)
                        if Edition.isWalter && !sync.isConfigured {
                            show("Connect first: tap the setup link from Mathias, or paste it under Settings (gear, top left).")
                            return
                        }
                        folderName = ""
                        moving = nil
                        copying = nil
                        askingFolderName = true
                    } label: { Label("New Folder", systemImage: "folder.badge.plus") }
                }
                // Im iCloud-Projekt: eine neue .tex aus der Vorlage (legt der Mac an und setzt sie)
                if store.isIcloudProject(currentFolder) {
                    Button {
                        texName = ""
                        askingTexName = true
                    } label: { Label("New LaTeX Document", systemImage: "doc.text") }
                }
                // Walters App: ein neues LaTeX-Dokument aus Fotos von Papierzetteln
                if Edition.isWalter && store.isIcloudProject(currentFolder) {
                    photoTexMenu
                }
                // Mathias' App (Wunsch 28.12.): Fotos als PDF-Dokument zum Bemalen
                if !Edition.isWalter {
                    photoDocMenu
                }
                Button { importing = true } label: {
                    Label("Import PDF, Markdown or Image", systemImage: "doc.badge.plus")
                }
                Button {
                    tabs.open(store.createNotebook(inFolder: currentFolder))
                    Task { await sync.syncLibrary() }
                } label: { Label("New Notebook", systemImage: "square.and.pencil") }
            }
        }
        .fileImporter(isPresented: $importing,
                      allowedContentTypes: [.pdf, .image] + MarkdownTypesetter.contentTypes) { result in
            do {
                let url = try result.get()
                // Ein Bild wird ein PDF mit einer weißen Seite (PhotoPDF)
                if PhotoPDF.isImage(url) {
                    importPhotoFile(url, inFolder: currentFolder)
                    return
                }
                // Nach dem Inhalt: Was kein PDF ist, wird als Markdown gesetzt
                if MarkdownTypesetter.isMarkdown(url) {
                    importMarkdown(url, inFolder: currentFolder)
                    return
                }
                let doc = try store.importPDF(from: url, inFolder: currentFolder)
                tabs.open(doc)
                Task { await sync.syncLibrary() }
            } catch {
                importError = error.localizedDescription
            }
        }
    }

    /// Ordner und Dokumente der Übersicht. Wunsch 29.12.: auf der obersten Ebene die Ordner als Liste (Standard), oben die
    /// mit Stern; darunter die Dokumente ohne Ordner wie bisher als Kacheln (nur, wenn es welche gibt). Umgeschaltet auf
    /// Kacheln (und in einem Ordner) alles wie bisher in einem Raster. Eigene Ausdrücke für den Typprüfer (siehe `overview`)
    @ViewBuilder private var overviewItems: some View {
        if showsFolderList && !folders.isEmpty {
            folderList
                .padding(.horizontal, 24)
                .padding(.top, 12)
                .padding(.bottom, visibleDocs.isEmpty ? 24 : 0)
                .id(Self.listAnchor)
        }
        if !showsFolderList || !visibleDocs.isEmpty {
            tileGrid.padding(24).id(Self.topAnchor)
        }
    }

    private var tileGrid: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 150, maximum: 220), spacing: 24)], spacing: 28) {
            if currentFolder == nil && foldersAsTiles {
                ForEach(folders, id: \.self) { name in
                    FolderCard(name: name, count: shownDocs.filter { $0.folder == name }.count,
                               isTemp: name == DocumentStore.tempFolder, isProject: store.isProject(name),
                               isIcloud: store.isIcloudProject(name), share: store.share(name),
                               isFavorite: store.isFavorite(name), onStar: { toggleFavorite(name) })
                        .onTapGesture { currentFolder = name }
                        .dropDestination(for: String.self) { ids, _ in moveDocs(ids, to: name) }
                        .contextMenu { folderMenu(name) }
                }
            }
            ForEach(visibleDocs) { doc in
                DocCard(doc: doc)
                    .onTapGesture { tabs.open(doc) }
                    .draggable(doc.id.uuidString)
                    .contextMenu {
                        Button {
                            newTitle = doc.title
                            renaming = doc
                        } label: { Label("Rename", systemImage: "pencil") }
                        moveMenu(doc)
                        copyMenu(doc)
                        Button(role: .destructive) {
                            startDelete(doc)
                        } label: { Label("Delete", systemImage: "trash") }
                    }
            }
        }
    }

    /// Walters App: „New LaTeX Document from Photos“ in einem iCloud-Projekt. Antippen: der Scanner, lange drücken: auch
    /// Fotos aus der Mediathek
    private var photoTexMenu: some View {
        Menu {
            Button { askPhotoTexName(library: false) } label: {
                Label("Scan Paper Notes", systemImage: "doc.viewfinder")
            }
            Button { askPhotoTexName(library: true) } label: {
                Label("Choose Photos", systemImage: "photo.on.rectangle")
            }
        } label: {
            Label("New LaTeX Document from Photos", systemImage: "camera")
        } primaryAction: {
            askPhotoTexName(library: false)
        }
    }

    /// Mathias' App (Wunsch 28.12.): ein neues PDF-Dokument aus Fotos, je Foto eine weiße A4-Seite zum Bemalen
    /// (PhotoPDF). Antippen: aus der Mediathek wählen (ein eben aufgenommenes Foto liegt dort ganz unten); lange
    /// drücken: auch gleich ein Foto aufnehmen oder Papierseiten scannen
    private var photoDocMenu: some View {
        Menu {
            Button { addPhotos(.library) } label: { Label("Choose Photos", systemImage: "photo.on.rectangle") }
            Button { addPhotos(.camera) } label: { Label("Take Photo", systemImage: "camera") }
            Button { addPhotos(.scanner) } label: { Label("Scan Pages", systemImage: "doc.viewfinder") }
        } label: {
            Label("New Document from Photos", systemImage: "photo.badge.plus")
        } primaryAction: {
            addPhotos(.library)
        }
    }

    /// Was gerade dauert: Markdown setzen, Fotos für den Mac hinaufschicken, Fotos zu einem PDF machen. Eine eigene
    /// Eigenschaft, damit body dem Typprüfer nicht zu viel wird (siehe `overview`)
    @ViewBuilder private var progressOverlay: some View {
        if typesetting > 0 {
            ProgressView("Typesetting Markdown …")
                .padding(20)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
        } else if sendingPhotos {
            ProgressView("Sending photos …")
                .padding(20)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
        } else if preparingPhotos > 0 {
            ProgressView("Preparing photos …")
                .padding(20)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
        }
    }
}

/// Woher die Fotos eines neuen Foto-Dokuments kommen (photoDocMenu)
enum PhotoSource {
    case library, camera, scanner
}

/// Kopien, die iOS bei „Öffnen in“ und Teilen in Dokumente/Inbox der App legt: Nach dem Import sind sie doppelt, und
/// die App muss sie selbst löschen (Runde 409: jedes geteilte Foto und PDF blieb sonst für immer liegen). Dateien
/// anderswo (aus „Import“, Test-Links) bleiben unberührt
enum InboxCopy {
    static func discard(_ url: URL) {
        guard url.isFileURL else { return }
        let inbox = URL.documentsDirectory.appendingPathComponent("Inbox", isDirectory: true)
            .standardizedFileURL.resolvingSymlinksInPath().path
        let path = url.standardizedFileURL.resolvingSymlinksInPath().path
        guard path.hasPrefix(inbox + "/") else { return }
        do {
            try FileManager.default.removeItem(at: url)
            NSLog("Inbox: Kopie gelöscht: %@", url.lastPathComponent)
        } catch {
            NSLog("Inbox: Kopie nicht gelöscht: %@ (%@)", url.lastPathComponent, error.localizedDescription)
        }
    }
}

/// Was gerade gelöscht ist und sich noch zurückholen lässt: ein Dokument oder ein ganzer Ordner (Wunsch 10.12.)
struct PendingDelete {
    let id = UUID()
    /// Ein ganzer Ordner (nil: ein einzelnes Dokument)
    let folder: String?
    /// Die Dokumente, wie sie beim Löschen waren (beim Ordner: alle darin)
    let docs: [NoteDocument]
    /// Mit wem der Ordner geteilt ist: Dort verschwindet er auch
    let sharedWith: [String]
    /// Tabs dieser Dokumente: zu, bis „Undo“ sie wieder öffnet
    let tabs: [TabsModel.ParkedTab]

    var docIDs: Set<UUID> { Set(docs.map(\.id)) }

    /// Die Zeile über „Undo“
    var message: String {
        guard let folder else { return "“\(docs.first?.title ?? "")” deleted" }
        let n = docs.count
        let what = n == 0 ? "Folder “\(folder)” deleted"
            : n == 1 ? "Folder “\(folder)” and 1 document deleted"
            : "Folder “\(folder)” and \(n) documents deleted"
        return sharedWith.isEmpty ? what : what + ", also for " + sharedWith.joined(separator: ", ")
    }
}

/// Server und Schlüssel aus einem Einrichtungslink (notizbuch://setup?url=…&key=…), bis sie bestätigt sind. Walters App
/// hat seit 6.12. ein eigenes Schema (notizbuch-walter://, BN_URL_SCHEME in build-walter.sh), damit sein Link auf einem
/// Gerät mit beiden Apps nie in Mathias' App landet; gelesen werden beide (auch beim Einsetzen in den Einstellungen)
private struct SetupLink {
    let server: String?
    let key: String?

    static let schemes: Set<String> = ["notizbuch", "notizbuch-walter"]

    static func isSetupURL(_ url: URL) -> Bool {
        schemes.contains(url.scheme?.lowercased() ?? "") && url.host?.lowercased() == "setup"
    }

    init(server: String?, key: String?) {
        self.server = server
        self.key = key
    }

    /// nil: kein Einrichtungslink, oder einer ohne Server und Schlüssel
    init?(url: URL) {
        guard Self.isSetupURL(url),
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        let value = { (name: String) -> String? in
            items.first(where: { $0.name == name })?.value?.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        let server = value("url").flatMap { $0.isEmpty ? nil : $0 }
        let key = value("key").flatMap { $0.isEmpty ? nil : $0 }
        guard server != nil || key != nil else { return nil }
        self.init(server: server, key: key)
    }

    /// Aus eingesetztem Text, etwa einer ganzen Mail: der erste Einrichtungslink darin, bis zum nächsten Leerraum oder
    /// Zeichen, das in so einem Link nicht vorkommt (etwa > oder "). Satzzeichen am Ende („…&key=walter.abc.“) gehören
    /// nicht dazu: Schlüssel enden nie darauf
    init?(text: String) {
        let schemes = Self.schemes.sorted(by: { $0.count > $1.count })
            .map { NSRegularExpression.escapedPattern(for: $0) }.joined(separator: "|")
        guard let regex = try? NSRegularExpression(pattern: "(?:\(schemes))://setup[^\\s<>\"'()\\[\\]{}]*",
                                                   options: .caseInsensitive) else { return nil }
        let ns = text as NSString
        for match in regex.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            var candidate = ns.substring(with: match.range)
            while let last = candidate.last, ".,;:!?".contains(last) { candidate.removeLast() }
            if let url = URL(string: candidate), let link = SetupLink(url: url) {
                self = link
                return
            }
        }
        return nil
    }

    var title: String {
        server != nil ? "Sync with This Server?" : "Change the Sync Key?"
    }

    var message: String {
        let change: String
        if let server = server {
            // Der Rechnername des Servers (ohne Benutzerteil vor einem @), sonst die ganze Adresse
            let host = URL(string: server)?.host ?? server
            change = "A link wants to switch sync to “\(host)”. Your notes will then go to this server."
        } else {
            change = "A link wants to change the sync key."
        }
        return change + " Only apply it if the link comes from your own setup."
    }
}

extension LibraryView {
    private var emptyFolders: [String] {
        emptyFoldersRaw.split(separator: "\n").map(String.init)
    }

    /// Alle Ordner: zuerst „temp“ (immer da), dann die aus den Dokumenten (kommen auch über den Sync), die noch leeren
    /// und die Projekt-Ordner, die der Mac meldet, auch ohne Dokument (etwa ein eben angelegtes iCloud-Projekt). Ohne die
    /// gelöschten: den, der noch rückgängig zu machen ist, und Projekt-Ordner, die der Mac gerade samt Dokumenten
    /// beiseitelegt (oder deren Auftrag noch hinauf muss). Die mit Stern stehen vor allen anderen (Wunsch 29.12.), unter
    /// sich ebenso geordnet: temp zuerst, falls es einen hat, dann nach Namen
    private var folders: [String] {
        let temp = DocumentStore.tempFolder
        var names = Set(store.documents.compactMap(\.folder) + emptyFolders)
        let keys = Set(names.map(DocumentStore.folderKey))
        for name in store.projectFolderNames where !keys.contains(DocumentStore.folderKey(name)) { names.insert(name) }
        let removing = store.hiddenFolders.union(sync.projectDeletions.map(DocumentStore.folderKey))
        names = names.filter { $0 != deleting?.folder && !removing.contains(DocumentStore.folderKey($0)) }
        let all = [temp] + names
            .subtracting([temp])
            .sorted { $0.localizedStandardCompare($1) == .orderedAscending }
        return all.filter { store.isFavorite($0) } + all.filter { !store.isFavorite($0) }
    }

    /// Die Übersicht zeigt die Ordner als Liste (oberste Ebene, nicht auf Kacheln umgeschaltet)
    private var showsFolderList: Bool { currentFolder == nil && !foldersAsTiles }

    /// Die Ordner als Liste (Wunsch 29.12.): eine schmale Zeile je Ordner, damit möglichst viele auf den Schirm gehen. Oben
    /// die mit Stern in einem eigenen Block, darunter die übrigen
    private var folderList: some View {
        let names = folders
        var counts: [String: Int] = [:]
        for doc in shownDocs { if let folder = doc.folder { counts[folder, default: 0] += 1 } }
        let starred = names.filter { store.isFavorite($0) }
        let others = names.filter { !store.isFavorite($0) }
        return VStack(spacing: 12) {
            if !starred.isEmpty { folderGroup(starred, counts: counts) }
            if !others.isEmpty { folderGroup(others, counts: counts) }
        }
    }

    /// Ein Block der Liste: weiß, mit dünnen Linien zwischen den Zeilen (ab dem Namen)
    private func folderGroup(_ names: [String], counts: [String: Int]) -> some View {
        VStack(spacing: 0) {
            // id = der Name (nicht die Stelle): „Zurück“ rollt zu ihm (scrollAfterFolderChange)
            ForEach(Array(names.enumerated()), id: \.element) { index, name in
                folderRow(name, count: counts[name] ?? 0)
                if index < names.count - 1 {
                    Divider().padding(.leading, 82)
                }
            }
        }
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .shadow(color: .black.opacity(0.05), radius: 2, y: 1)
    }

    private func folderRow(_ name: String, count: Int) -> some View {
        FolderRow(name: name, count: count, isTemp: name == DocumentStore.tempFolder, isProject: store.isProject(name),
                  isIcloud: store.isIcloudProject(name), share: store.share(name), isFavorite: store.isFavorite(name),
                  onStar: { toggleFavorite(name) })
            .onTapGesture { currentFolder = name }
            .dropDestination(for: String.self) { ids, _ in moveDocs(ids, to: name) }
            .contextMenu { folderMenu(name) }
    }

    /// Stern antippen (Wunsch 29.12.): Der Ordner kommt nach oben bzw. zurück zu den übrigen. Gleich hinauf, damit die
    /// anderen Geräte es mit ihrem nächsten Abgleich haben
    private func toggleFavorite(_ name: String) {
        withAnimation(.easeOut(duration: 0.25)) {
            store.setFavorite(name, !store.isFavorite(name))
        }
        Task { await sync.syncLibrary() }
    }

    /// Das Menü eines Ordners (lange drücken), in der Liste und auf den Kacheln gleich. temp hat nur den Stern
    @ViewBuilder
    private func folderMenu(_ name: String) -> some View {
        Button { toggleFavorite(name) } label: {
            if store.isFavorite(name) {
                Label("Remove from Favorites", systemImage: "star.slash")
            } else {
                Label("Add to Favorites", systemImage: "star")
            }
        }
        if name != DocumentStore.tempFolder {
            Button {
                folderName = name
                renamingFolder = name
            } label: { Label("Rename Folder", systemImage: "pencil") }
            // Ein bestehender Ordner wird iCloud-Projekt (Projekte am Mac bleiben, wie sie sind)
            if !store.isProject(name) && sync.isConfigured {
                Button { requestIcloud(name) } label: {
                    Label("Make iCloud Project", systemImage: "icloud.and.arrow.up")
                }
            }
            // Mit einem anderen Konto teilen (Wunsch 6.12.), oder einen geteilten wieder abgeben
            if sync.isConfigured {
                Button { sharing = name } label: {
                    Label(store.share(name)?.von != nil ? "Shared with Me …" : "Share with …",
                          systemImage: "person.2")
                }
            }
            Button(role: .destructive) { removeFolder(name) } label: {
                Label("Dissolve Folder", systemImage: "folder.badge.minus")
            }
            // Wunsch 10.12.: den Ordner samt Dokumenten löschen, ohne Nachfrage, kurz „Undo“. Ein Projekt-Ordner: Der Mac
            // sichert die Dokumente und legt seinen Ordner beiseite. Nicht ein Ordner, den ein anderes Konto mit diesem
            // teilt („Remove from My Library“ unter „Shared with Me …“; der Server löschte sonst nur, was dieses Konto
            // darin angelegt hat)
            if store.share(name)?.von == nil {
                Button(role: .destructive) { startDelete(folder: name) } label: {
                    Label("Delete Folder", systemImage: "trash")
                }
            }
        }
    }

    /// Text unter „This Folder Is Empty“
    private var emptyHint: String {
        guard let folder = currentFolder else { return "Create a notebook or import a PDF or Markdown file." }
        if store.isIcloudProject(folder) {
            let mac = store.projectFolders[DocumentStore.folderKey(folder)] ?? folder
            // Walters Ordner liegen in Mathias' iCloud unter „Walter“, das mit ihm geteilt ist
            if Edition.isWalter { return "Tap “New LaTeX Document”, or put .tex files into the shared iCloud folder › \(folder)." }
            return "Tap “New LaTeX Document”, or put .tex files into iCloud Drive › Claude icloud › Notizbuch › \(mac)."
        }
        return "Create a notebook here, or move a document here (long press)."
    }

    /// Ein Link an die App: Einrichtungslink, im Debug-Build die Test-Links, sonst PDFs und Markdown aus einer anderen
    /// App (Dateien, Mail, AirDrop …). Eine eigene Funktion statt des Abschlusses in body (siehe `overview`)
    private func handleOpenURL(_ url: URL) {
        // Einrichtungslink: notizbuch://setup?url=https://…&key=…
        // Gilt erst nach Bestätigung: Ein Link, etwa von einer Webseite, soll die Synchronisation nicht unbemerkt
        // auf einen fremden Server umstellen können
        if SetupLink.isSetupURL(url) {
            if let setup = SetupLink(url: url) { pendingSetup = setup }
            return
        }
        #if DEBUG
        // Nur für Tests im Simulator: notizbuch://debug/lernen?open öffnet die Lernwörter (der Rest in LernView)
        if url.scheme == "notizbuch", url.host == "debug", url.path == "/lernen" {
            if url.query?.contains("open") == true { showLernen = true }
            return
        }
        // Nur für Tests im Simulator: notizbuch://debug/new legt ein Notizbuch an und öffnet es (wie der Knopf)
        if url.scheme == "notizbuch", url.host == "debug", url.path == "/new" {
            tabs.open(store.createNotebook(inFolder: currentFolder))
            Task { await sync.syncLibrary() }
            return
        }
        #if DEBUG
        // Nur für Tests im Simulator (ohne Kamera): notizbuch://debug/texfromphotos?name=<Titel>&n=2 wie „New
        // LaTeX Document from Photos“ im geöffneten Ordner, mit n Zetteln in Schreibschrift
        if url.scheme == "notizbuch", url.host == "debug", url.path == "/texfromphotos" {
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            let name = items.first(where: { $0.name == "name" })?.value ?? "Notes from Photos"
            let n = Int(items.first(where: { $0.name == "n" })?.value ?? "") ?? 2
            guard let folder = currentFolder else {
                NSLog("Bibliothek-Debug: texfromphotos: kein Ordner offen")
                return
            }
            NSLog("Bibliothek-Debug: texfromphotos „%@“ in %@, %d Zettel", name, folder, n)
            photosTaken(PaperPhotos.samples(n), folder: folder, name: name)
            return
        }
        // Nur für Tests im Simulator: notizbuch://debug/photodoc?n=2&kind=board|paper wie „New Document from Photos“ im
        // geöffneten Ordner, mit n Probefotos (Tafel quer, Vorgabe, oder Zettel hoch); debug/photopick?source=library|
        // camera|scanner öffnet die Auswahl wie der Knopf
        if url.scheme == "notizbuch", url.host == "debug", url.path == "/photodoc" || url.path == "/photopick" {
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            func value(_ name: String) -> String? { items.first(where: { $0.name == name })?.value }
            if url.path == "/photopick" {
                let source: PhotoSource = value("source") == "camera" ? .camera
                    : value("source") == "scanner" ? .scanner : .library
                NSLog("Bibliothek-Debug: photopick %@ in %@", value("source") ?? "library", currentFolder ?? "-")
                addPhotos(source)
                return
            }
            let board = value("kind") != "paper"
            let images = board ? PaperPhotos.boardSamples(Int(value("n") ?? "") ?? 1)
                : PaperPhotos.samples(Int(value("n") ?? "") ?? 1)
            NSLog("Bibliothek-Debug: photodoc %ld %@ in %@", images.count, board ? "Tafel" : "Zettel",
                  currentFolder ?? "-")
            let now = Date()
            makePhotoDocument(folder: currentFolder) {
                images.compactMap { image in autoreleasepool { PhotoPDF.photo(image, taken: now) } }
            }
            return
        }
        #endif
        // Nur für Tests im Simulator: notizbuch://debug/import?file=<Name in Dokumente> wie „Öffnen in“
        if url.scheme == "notizbuch", url.host == "debug", url.path == "/import",
           let name = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?
               .first(where: { $0.name == "file" })?.value {
            openFile(URL.documentsDirectory.appendingPathComponent(name))
            return
        }
        // Nur für Tests im Simulator: debug/open?id=<UUID> öffnet ein Dokument wie Antippen seiner Karte,
        // debug/folder?name=<Ordner> (ohne name: oberste Ebene), debug/share?folder=<Ordner> („Share with …“,
        // &close schließt), debug/settings (&close schließt), debug/copy?id=<UUID>&folder=<Ordner> wie „Copy to
        // Folder“, debug/docs (alle Dokumente ins Protokoll), debug/close (zurück zur Übersicht wie der Pfeil),
        // debug/deletefolder?name=<Ordner> wie „Delete Folder“, debug/undo wie „Undo“, debug/commit (endgültig,
        // ohne die Sekunden abzuwarten), debug/folders (die Ordner der Übersicht ins Protokoll), debug/favorite?name=
        // <Ordner>&on=1|0 wie der Stern, debug/tiles?on=1|0 wie der Knopf Liste/Kacheln, debug/emptyfolders?n=40 legt
        // leere Ordner „Rolle 01“ … an, damit die Liste länger als der Schirm wird (&clear nimmt sie wieder weg)
        if url.scheme == "notizbuch", url.host == "debug",
           ["/open", "/folder", "/share", "/settings", "/copy", "/docs", "/close", "/deletefolder", "/undo", "/commit",
            "/folders", "/favorite", "/tiles", "/emptyfolders"].contains(url.path) {
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            func value(_ name: String) -> String? { items.first(where: { $0.name == name })?.value }
            let close = items.contains(where: { $0.name == "close" })
            switch url.path {
            case "/open":
                store.reload()
                if let id = value("id").flatMap(UUID.init(uuidString:)),
                   let doc = store.documents.first(where: { $0.id == id }) {
                    tabs.open(doc)
                    NSLog("Bibliothek-Debug: open %@", doc.title)
                } else {
                    NSLog("Bibliothek-Debug: open: kein Dokument %@", value("id") ?? "-")
                }
            case "/folder":
                currentFolder = value("name")
            case "/share":
                sharing = close ? nil : value("folder")
            case "/copy":
                if let id = value("id").flatMap(UUID.init(uuidString:)),
                   let doc = store.documents.first(where: { $0.id == id }), let folder = value("folder"),
                   let made = copy(doc, to: folder) {
                    NSLog("Bibliothek-Debug: copy „%@“ → %@: %@ „%@“", doc.title, folder, made.id.uuidString,
                          made.title)
                } else {
                    NSLog("Bibliothek-Debug: copy: nichts kopiert (%@)", url.query ?? "-")
                }
            case "/docs":
                for doc in store.documents {
                    let pdfPages = doc.kind == .pdf
                        ? CGPDFDocument(store.pdfURL(doc.id) as CFURL)?.numberOfPages ?? -1 : 0
                    NSLog("Bibliothek-Debug: doc %@ „%@“ in %@, %@, %ld Seiten, PDF %ld Seiten, %ld Striche, Kopie von %@",
                          doc.id.uuidString, doc.title, doc.folder ?? "-", doc.kind.rawValue, doc.pageCount,
                          pdfPages, store.loadDrawing(doc).strokes.count, doc.copiedFrom?.uuidString ?? "-")
                }
            case "/close":
                tabs.closeEditor()
            case "/deletefolder":
                if let name = value("name"), folders.contains(name) {
                    startDelete(folder: name)
                    NSLog("Bibliothek-Debug: deletefolder „%@“: %@", name, deleting?.message ?? "-")
                } else {
                    NSLog("Bibliothek-Debug: deletefolder: kein Ordner %@", value("name") ?? "-")
                }
            case "/undo":
                NSLog("Bibliothek-Debug: undo %@", deleting?.message ?? "(nichts)")
                undoDelete()
            case "/commit":
                NSLog("Bibliothek-Debug: commit %@", deleting?.message ?? "(nichts)")
                commitDelete()
            case "/folders":
                NSLog("Bibliothek-Debug: folders %@ · Projekte %@ · wird gelöscht %@ · Auftrag offen %@",
                      folders.joined(separator: " | "), store.projectFolderNames.joined(separator: " | "),
                      store.hiddenFolders.sorted().joined(separator: " | "),
                      sync.projectDeletions.joined(separator: " | "))
                NSLog("Bibliothek-Debug: Sterne %@ · noch hinauf %@ · %@",
                      folders.filter { store.isFavorite($0) }.joined(separator: " | "),
                      store.favoritesPending.sorted().joined(separator: " | "), foldersAsTiles ? "Kacheln" : "Liste")
            case "/favorite":
                if let name = value("name"), folders.contains(name) {
                    let on = value("on").map { $0 != "0" } ?? !store.isFavorite(name)
                    if on != store.isFavorite(name) { toggleFavorite(name) }
                    NSLog("Bibliothek-Debug: favorite „%@“ %@", name, on ? "an" : "aus")
                } else {
                    NSLog("Bibliothek-Debug: favorite: kein Ordner %@", value("name") ?? "-")
                }
            case "/tiles":
                foldersAsTiles = value("on").map { $0 != "0" } ?? !foldersAsTiles
                NSLog("Bibliothek-Debug: tiles %@", foldersAsTiles ? "Kacheln" : "Liste")
            case "/emptyfolders":
                if items.contains(where: { $0.name == "clear" }) {
                    emptyFoldersRaw = emptyFolders.filter { !$0.hasPrefix("Rolle ") }.joined(separator: "\n")
                } else {
                    let n = min(max(value("n").flatMap { Int($0) } ?? 40, 1), 200)
                    let made = (1...n).map { "Rolle " + String(format: "%02ld", $0) }.filter { !folders.contains($0) }
                    emptyFoldersRaw = (emptyFolders + made).joined(separator: "\n")
                }
                NSLog("Bibliothek-Debug: emptyfolders, jetzt %ld Ordner", folders.count)
            default:
                showSettings = !close
            }
            return
        }
        #endif
        // Nur Dateien (Info.plist bietet die App für PDF, Markdown und Bilder an)
        guard url.isFileURL else { return }
        openFile(url)
    }

    /// Eine Datei aus einer anderen App: PDF, Bild (wird ein PDF mit weißer Seite, PhotoPDF) oder (nach dem Inhalt)
    /// Markdown, in einem neuen Tab, auch wenn gerade ein Dokument offen ist
    private func openFile(_ url: URL) {
        if PhotoPDF.isImage(url) {
            importPhotoFile(url, inFolder: nil)
            return
        }
        if MarkdownTypesetter.isMarkdown(url) {
            importMarkdown(url, inFolder: nil)
            return
        }
        // importPDF kopiert die Datei, die Kopie in der Inbox braucht es danach nicht mehr
        defer { InboxCopy.discard(url) }
        do {
            tabs.open(try store.importPDF(from: url))
        } catch {
            importError = error.localizedDescription
        }
    }

    /// Ein neues Foto-Dokument im geöffneten Ordner (photoDocMenu): Fotos aus der Mediathek (je Foto eine Seite, in der
    /// gewählten Reihenfolge), ein Foto aus der Kamera (ohne Blitz, einschalten lässt er sich dort) oder Seiten aus dem
    /// Scanner (gerade gerückt und zugeschnitten; ohne Kamera, im Simulator, die Mediathek)
    private func addPhotos(_ source: PhotoSource) {
        let folder = currentFolder
        switch source {
        case .library:
            PhotoLibraryPicker.present(limit: PhotoPDF.maxCount) { files, temp in
                guard !files.isEmpty else {
                    try? FileManager.default.removeItem(at: temp)
                    return
                }
                NSLog("Fotos: %ld aus der Mediathek für ein neues Dokument", files.count)
                // Ohne Dateinamen: Die Mediathek liefert nur Namen wie IMG_1234, der Name wird Datum und Uhrzeit
                makePhotoDocument(folder: folder) {
                    defer { try? FileManager.default.removeItem(at: temp) }
                    return files.compactMap { file in autoreleasepool { PhotoPDF.photo(contentsOf: file) } }
                }
            }
        case .camera, .scanner:
            PaperScanner.present(from: nil, camera: source == .camera) { images in
                guard !images.isEmpty else { return }
                let now = Date()
                makePhotoDocument(folder: folder) {
                    images.compactMap { image in autoreleasepool { PhotoPDF.photo(image, taken: now) } }
                }
            }
        }
    }

    /// Ein Bild aus einer anderen App (Öffnen in, Teilen) oder aus „Import“: ein PDF mit einer weißen Seite. Die Kopie,
    /// die iOS dafür in die Inbox legt, ist gelesen danach überflüssig
    private func importPhotoFile(_ url: URL, inFolder folder: String?) {
        makePhotoDocument(folder: folder, file: url) {
            defer { InboxCopy.discard(url) }
            return [PhotoPDF.photo(contentsOf: url)].compactMap { $0 }
        }
    }

    /// Macht aus den Fotos (`load` läuft nicht auf dem Hauptthread) ein PDF mit je einer weißen A4-Seite und öffnet es
    /// als neues Dokument in einem Tab. `file`: Name aus dem Dateinamen, wenn er etwas sagt
    private func makePhotoDocument(folder: String?, file: URL? = nil,
                                   _ load: @escaping @Sendable () -> [PhotoPDF.Photo]) {
        preparingPhotos += 1
        Task { @MainActor in
            let started = Date()
            let made = await Task.detached(priority: .userInitiated) { () -> (pdf: Data, title: String, count: Int)? in
                let photos = load()
                guard !photos.isEmpty else { return nil }
                return (PhotoPDF.pdf(photos), PhotoPDF.title(for: photos, file: file), photos.count)
            }.value
            preparingPhotos -= 1
            guard let made else {
                importError = "Could not read the photo."
                return
            }
            do {
                let doc = try store.importGeneratedPDF(made.pdf, title: made.title, inFolder: folder)
                NSLog("Fotos: Dokument „%@“, %ld Seiten, PDF %ld KB, %.1f s", made.title, made.count,
                      made.pdf.count / 1024, Date().timeIntervalSince(started))
                tabs.open(doc)
                await sync.syncLibrary()
            } catch {
                importError = error.localizedDescription
            }
        }
    }

    /// Markdown wird erst auf Seiten gesetzt (ein, zwei Sekunden), dann öffnet es wie ein importiertes PDF in einem Tab
    private func importMarkdown(_ url: URL, inFolder folder: String?) {
        typesetting += 1
        Task { @MainActor in
            defer { InboxCopy.discard(url) }
            do {
                let doc = try await store.importMarkdown(from: url, inFolder: folder)
                typesetting -= 1
                tabs.open(doc)
                await sync.syncLibrary()
            } catch {
                typesetting -= 1
                importError = error.localizedDescription
            }
        }
    }

    private var visibleDocs: [NoteDocument] {
        shownDocs.filter { $0.folder == currentFolder }
    }

    /// Alle Dokumente ohne die gerade gelöschten
    private var shownDocs: [NoteDocument] {
        guard let gone = deleting?.docIDs, !gone.isEmpty else { return store.documents }
        return store.documents.filter { !gone.contains($0.id) }
    }

    /// Sofort weg aus der Übersicht, ohne Nachfrage; ein paar Sekunden lang lässt es sich zurückholen
    private func startDelete(_ doc: NoteDocument) {
        commitDelete()
        begin(PendingDelete(folder: nil, docs: [doc], sharedWith: [], tabs: tabs.park([doc.id])), seconds: 6)
    }

    /// Einen Ordner samt Dokumenten löschen (Wunsch 10.12.): wie ein Dokument sofort weg, ohne Nachfrage, mit etwas mehr
    /// Zeit für „Undo“
    private func startDelete(folder name: String) {
        commitDelete()
        let docs = shownDocs.filter { $0.folder == name }
        begin(PendingDelete(folder: name, docs: docs, sharedWith: store.share(name)?.mit ?? [],
                            tabs: tabs.park(Set(docs.map(\.id)))), seconds: 10)
    }

    private func begin(_ pending: PendingDelete, seconds: Double) {
        deleting = pending
        deleteTimer = Task { @MainActor in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled else { return }
            commitDelete()
        }
    }

    private func undoDelete() {
        deleteTimer?.cancel()
        deleteTimer = nil
        guard let undone = deleting else { return }
        deleting = nil
        // Die Tabs der Dokumente wieder auf (sie gingen beim Löschen zu)
        tabs.restore(undone.tabs)
    }

    /// Das gerade Gelöschte endgültig löschen (auch am Server und auf den anderen Geräten)
    private func commitDelete() {
        deleteTimer?.cancel()
        deleteTimer = nil
        guard let gone = deleting else { return }
        deleting = nil
        guard let folder = gone.folder else {
            for old in gone.docs {
                let doc = store.documents.first { $0.id == old.id } ?? old
                sync.noteDeleted(doc.id)
                store.delete(doc)
            }
            return
        }
        emptyFoldersRaw = emptyFolders.filter { $0 != folder }.joined(separator: "\n")
        // Endgültig gelöscht: auch sein Stern (bis dahin bleibt er, für „Undo“)
        if store.isFavorite(folder) { store.setFavorite(folder, false) }
        if store.isProject(folder) && sync.isConfigured {
            // Projekt-Ordner („Dateien beiseitelegen“): Der Mac sichert die Dokumente in seinen Ordner, legt ihn beiseite
            // (am Mac und in iCloud) und löscht dann die Dokumente. Bis dahin zeigt die Bibliothek den Ordner nicht mehr
            sync.deleteProjectFolder(folder)
        } else {
            for old in gone.docs {
                // Der aktuelle Stand; inzwischen anderswo gelöscht oder in einen anderen Ordner gekommen: bleibt
                guard let doc = store.documents.first(where: { $0.id == old.id }), doc.folder == folder else { continue }
                sync.noteDeleted(doc.id)
                store.delete(doc)
            }
        }
        let shared = !gone.sharedWith.isEmpty
        Task {
            // Geteilt: die Freigaben weg (ein neuer Ordner gleichen Namens wäre sonst gleich wieder geteilt)
            if shared { await sync.unshareAll(folder) }
            await sync.syncLibrary()
        }
    }

    @ViewBuilder
    private func moveMenu(_ doc: NoteDocument) -> some View {
        Menu {
            ForEach(folders.filter { $0 != doc.folder }, id: \.self) { name in
                Button(name) { move(doc, to: name) }
            }
            Button {
                folderName = ""
                moving = doc
                copying = nil
                askingFolderName = true
            } label: { Label("New Folder …", systemImage: "folder.badge.plus") }
            if doc.folder != nil {
                Divider()
                Button { move(doc, to: nil) } label: { Label("Remove from Folder", systemImage: "arrow.up.doc") }
            }
        } label: { Label("Move to Folder", systemImage: "folder") }
    }

    /// Eine Kopie in einen Ordner (Wunsch 7.12.: ein Dokument in zwei Ordnern haben). Auch in den eigenen Ordner: dann
    /// als „<Name> copy“ daneben
    @ViewBuilder
    private func copyMenu(_ doc: NoteDocument) -> some View {
        Menu {
            ForEach(folders, id: \.self) { name in
                Button(name) { copy(doc, to: name) }
            }
            Button {
                folderName = ""
                copying = doc
                moving = nil
                askingFolderName = true
            } label: { Label("New Folder …", systemImage: "folder.badge.plus") }
        } label: { Label("Copy to Folder", systemImage: "doc.on.doc") }
    }

    private func move(_ doc: NoteDocument, to folder: String?) {
        store.move(doc, to: folder)
        if let folder { emptyFoldersRaw = emptyFolders.filter { $0 != folder }.joined(separator: "\n") }
        Task { await sync.syncLibrary() }
    }

    /// Legt die Kopie an (sofort hier, auf den anderen Geräten nach dem Abgleich) und sagt, wo sie liegt
    @discardableResult
    private func copy(_ doc: NoteDocument, to folder: String) -> NoteDocument? {
        do {
            let made = try store.duplicate(doc, to: folder)
            emptyFoldersRaw = emptyFolders.filter { $0 != folder }.joined(separator: "\n")
            show(made.folder == doc.folder ? "Copied as “\(made.title)”"
                 : made.title == doc.title ? "Copied to “\(folder)”" : "Copied to “\(folder)” as “\(made.title)”")
            Task { await sync.syncLibrary() }
            return made
        } catch {
            show("Not copied: \(error.localizedDescription)")
            return nil
        }
    }

    private func moveDocs(_ ids: [String], to folder: String) -> Bool {
        let docs = store.documents.filter { ids.contains($0.id.uuidString) }
        for doc in docs { move(doc, to: folder) }
        return !docs.isEmpty
    }

    private func createFolder(_ raw: String, icloud: Bool = false) {
        let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        defer {
            moving = nil
            copying = nil
        }
        guard !name.isEmpty else { return }
        if let doc = moving {
            move(doc, to: name)
        } else if let doc = copying {
            copy(doc, to: name)
        } else if !folders.contains(name) {
            emptyFoldersRaw = (emptyFolders + [name]).joined(separator: "\n")
        }
        if icloud { requestIcloud(name) }
    }

    /// Der Mac legt den Ordner in iCloud Drive an und meldet das Projekt; mit dem nächsten Abgleich wird die Karte blau
    private func requestIcloud(_ name: String) {
        guard DocumentStore.folderKey(name) != DocumentStore.folderKey(DocumentStore.tempFolder) else {
            show("“temp” can't be an iCloud project")
            return
        }
        Task { @MainActor in
            do {
                try await sync.requestIcloudProject(name)
                show("The Mac is creating “\(name)” in iCloud Drive › Claude icloud › Notizbuch.")
            } catch {
                show("No iCloud project: \(SyncEngine.projectErrorText(error))")
            }
        }
    }

    /// Neue .tex im geöffneten iCloud-Projekt: Der Mac legt sie aus der Vorlage an, setzt sie und schickt das PDF
    private func createTex(_ raw: String) {
        let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, let folder = currentFolder else { return }
        Task { @MainActor in
            do {
                try await sync.requestTex(in: folder, name: name)
                show("“\(name)” requested. It shows up here once the Mac has typeset it.")
            } catch {
                show("Not created: \(SyncEngine.projectErrorText(error))")
            }
        }
    }

    /// „New LaTeX Document from Photos“: erst der Name (wie bei „New LaTeX Document“)
    private func askPhotoTexName(library: Bool) {
        guard sync.isConfigured else {
            show("Connect first: tap the setup link from Mathias, or paste it under Settings (gear, top left).")
            return
        }
        photoTexName = ""
        photoLibrary = library
        askingPhotoTexName = true
    }

    /// Nach dem Namen der Scanner (oder die Mediathek); erst, wenn die Nachfrage ganz weg ist
    private func takePhotosForTex() {
        let raw = photoTexName.trimmingCharacters(in: .whitespacesAndNewlines)
        let name = raw.isEmpty ? "Notes from Photos" : raw
        guard let folder = currentFolder else { return }
        let library = photoLibrary
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) {
            PaperScanner.present(from: nil, library: library) { images in
                photosTaken(images, folder: folder, name: name)
            }
        }
    }

    /// Die Fotos sind da (leer: abgebrochen): verkleinern und hinauf
    private func photosTaken(_ images: [UIImage], folder: String, name: String) {
        guard !images.isEmpty else { return }
        sendingPhotos = true
        Task { @MainActor in
            let jpegs = await Task.detached(priority: .userInitiated) { PaperPhotos.jpegs(images) }.value
            guard !jpegs.isEmpty else {
                sendingPhotos = false
                show("Could not read the photos.")
                return
            }
            sendPhotosForTex(jpegs, folder: folder, name: name)
        }
    }

    /// Schickt die Fotos an den Mac: Er legt „<name>.tex“ im Projekt an (gleich zu sehen, mit einem Hinweis), dann
    /// schreibt der Claude des Projekts sie aus den Fotos
    private func sendPhotosForTex(_ photos: [Data], folder: String, name: String) {
        sendingPhotos = true
        unsentPhotos = nil
        let device = UIDevice.current.userInterfaceIdiom == .phone ? "iPhone" : "iPad"
        Task { @MainActor in
            defer { sendingPhotos = false }
            do {
                try await sync.requestTexFromPhotos(in: folder, name: name, photos: photos, from: device)
                show("Claude is writing “\(name)” from \(PaperPhotos.named(photos.count)). It shows up here in a moment, "
                     + "the text a few minutes later.", seconds: 8)
            } catch {
                unsentPhotos = UnsentPhotos(folder: folder, name: name, photos: photos,
                                            error: "“\(name)” was not created: \(SyncEngine.projectErrorText(error))")
            }
        }
    }

    private func show(_ text: String, seconds: Double = 5) {
        noticeTask?.cancel()
        notice = text
        noticeTask = Task { @MainActor in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled else { return }
            notice = nil
        }
    }

    private func renameFolder(_ old: String, to raw: String) {
        let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name != old, name != DocumentStore.tempFolder else { return }
        for doc in store.documents where doc.folder == old { store.move(doc, to: name) }
        emptyFoldersRaw = emptyFolders.map { $0 == old ? name : $0 }.joined(separator: "\n")
        // Sein Stern geht mit
        store.moveFavorite(from: old, to: name)
        Task { await sync.syncLibrary() }
    }

    /// Löst einen Ordner auf; die Dokumente darin kommen auf die oberste Ebene, gelöscht wird nichts
    private func removeFolder(_ name: String) {
        for doc in store.documents where doc.folder == name { store.move(doc, to: nil) }
        emptyFoldersRaw = emptyFolders.filter { $0 != name }.joined(separator: "\n")
        // Den Ordner gibt es nicht mehr, also auch keinen Stern (ein neuer gleichen Namens hätte ihn sonst gleich)
        if store.isFavorite(name) { store.setFavorite(name, false) }
        Task { await sync.syncLibrary() }
    }

    /// Abstand der Meldungen unten (Rückgängig, „Copied to …“): bei offenen Tabs über „Back to …“, sonst läge die
    /// Meldung genau darauf (RC-Runde 7.12.)
    private var bottomMessageSpace: CGFloat { tabs.ids.isEmpty ? 20 : 64 }

    /// Ein offenes Dokument: sein Titel; mehrere: wie viele
    private var openTabsLabel: String {
        if tabs.ids.count == 1, let id = tabs.ids.first { return "Back to “\(tabs.title(for: id))”" }
        return "Back to \(tabs.ids.count) Tabs"
    }

    private var syncLine: String {
        if !sync.status.isEmpty { return "Sync: " + sync.status }
        guard let last = sync.lastSync else { return "Sync …" }
        return "Synced " + last.formatted(date: .omitted, time: .shortened)
    }
}

/// Server-Adresse und Schlüssel, einmal je Gerät eintragen
struct SyncSettingsView: View {
    @EnvironmentObject private var sync: SyncEngine
    @EnvironmentObject private var store: DocumentStore
    @Environment(\.dismiss) private var dismiss
    @State private var result: String?
    @State private var testing = false
    /// Ein eingesetzter Einrichtungslink, bis er bestätigt ist
    @State private var pastedSetup: SetupLink?

    /// Versionsnummer dieser App-Datei. build-ipa.sh setzt sie (Zahl der Commits, „+“ bei ungespeicherten Änderungen)
    /// und trägt Commit und Zeit ein; Bauten direkt aus Xcode heißen „1.0“ und haben keinen Commit. Walters TestFlight-
    /// Bauten behalten die Version und zählen nur die Build-Nummer hoch: dann steht sie in Klammern dahinter
    private static let versionNumber: String = {
        let info = Bundle.main.infoDictionary ?? [:]
        let number = info["CFBundleShortVersionString"] as? String ?? "?"
        let build = info["CFBundleVersion"] as? String ?? ""
        let shown = !build.isEmpty && build != number && !number.hasSuffix("." + build) ? "\(number) (\(build))" : number
        return (info["BNCommit"] as? String)?.hasSuffix("+") == true ? shown + "+" : shown
    }()

    private static let versionNote: String = {
        let info = Bundle.main.infoDictionary ?? [:]
        guard let commit = info["BNCommit"] as? String, !commit.isEmpty else { return "Built directly from Xcode." }
        let date = (info["BNDate"] as? String).map { "from \($0) " } ?? ""
        return "Build \(date)(\(commit)). The same number is in the name of the app file."
    }()

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("https://notizbuch.….workers.dev", text: $sync.serverURL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    SecureField("Key", text: $sync.key)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("Server")
                } footer: {
                    Text("Enter the same address and key on iPad and iPhone.")
                }
                // Einrichtungslink einsetzen (6.12.): Ein Link mit notizbuch:// ist in Mail oft nicht antippbar. PasteButton
                // liest die Zwischenablage ohne die Rückfrage „Einsetzen erlauben?“
                Section {
                    PasteButton(supportedContentTypes: [.url, .plainText]) { providers in
                        Task { await pasteSetup(providers) }
                    }
                } header: {
                    Text("Setup Link")
                } footer: {
                    Text("Copy the setup link, for example from an email, then tap Paste.")
                }
                Section {
                    Button(testing ? "Checking …" : "Check Connection") { checkConnection() }
                    .disabled(!sync.isConfigured || testing)
                    if let result { Text(result).foregroundStyle(.secondary) }
                    // Das Konto dieses Schlüssels (seit 6.12.: eigene Konten, etwa für Walter)
                    if sync.isConfigured, let account = store.account {
                        LabeledContent("Account", value: account.name)
                    }
                }
                if sync.isConfigured {
                    UsageSection()
                }
                Section {
                    LabeledContent("Version", value: Self.versionNumber)
                } footer: {
                    Text(Self.versionNote)
                }
            }
            .navigationTitle("Sync")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .alert(pastedSetup?.title ?? "",
                   isPresented: Binding(get: { pastedSetup != nil }, set: { if !$0 { pastedSetup = nil } }),
                   presenting: pastedSetup) { setup in
                Button("Cancel", role: .cancel) {}
                Button("Apply") {
                    if let server = setup.server { sync.serverURL = server }
                    if let key = setup.key { sync.key = key }
                    checkConnection()
                }
            } message: { setup in
                Text(setup.message)
            }
        }
    }

    private func checkConnection() {
        guard sync.isConfigured, !testing else { return }
        testing = true
        Task {
            do {
                let n = try await sync.test()
                result = "Connected, \(n) documents on the server"
                await sync.syncLibrary()
            } catch {
                result = error.localizedDescription
            }
            testing = false
        }
    }

    /// Text oder Adresse aus der Zwischenablage: der erste Einrichtungslink darin, erst nach „Apply“ übernommen
    private func pasteSetup(_ providers: [NSItemProvider]) async {
        var texts: [String] = []
        for provider in providers {
            if let text = await Self.text(from: provider) { texts.append(text) }
        }
        if let setup = texts.lazy.compactMap({ SetupLink(text: $0) }).first {
            result = nil
            pastedSetup = setup
        } else {
            result = "No setup link on the clipboard. Copy the whole link, from “notizbuch” to the end."
        }
    }

    private static func text(from provider: NSItemProvider) async -> String? {
        await withCheckedContinuation { continuation in
            if provider.canLoadObject(ofClass: URL.self) {
                _ = provider.loadObject(ofClass: URL.self) { url, _ in continuation.resume(returning: url?.absoluteString) }
            } else if provider.canLoadObject(ofClass: String.self) {
                _ = provider.loadObject(ofClass: String.self) { text, _ in continuation.resume(returning: text) }
            } else {
                continuation.resume(returning: nil)
            }
        }
    }
}

struct FolderCard: View {
    let name: String
    let count: Int
    var isTemp = false
    /// Ein Projekt-Ordner (ein Ordner am Mac und ein eigener Claude, claude.ai-Projekt liefert hinein): eigene Farbe
    var isProject = false
    /// Ein iCloud-Projekt (Ordner in „Claude icloud/Notizbuch“): Wolke statt Ordner
    var isIcloud = false
    /// Geteilt (Wunsch 6.12.): mit anderen Konten oder von einem anderen Konto
    var share: FolderShare? = nil
    /// Mit Stern (Wunsch 29.12.): oben links auf der Kachel, antippen setzt bzw. nimmt ihn (`onStar`)
    var isFavorite = false
    var onStar: (() -> Void)? = nil

    /// „Shared with Walter“ bzw. „From Walter“, nil wenn nicht geteilt
    private var shareText: String? {
        if let from = share?.von { return "From \(from)" }
        if let names = share?.mit, !names.isEmpty { return "Shared with " + names.joined(separator: ", ") }
        return nil
    }

    /// Die Farbe des Ordners, aus der Palette der Leiste (Wunsch 6.12.): iCloud-Projekte grün (eigene Farbe für die neue
    /// Ordnerart), Projekt-Ordner am Mac blau, alle anderen (auch temp) grau
    private var ink: Color {
        isIcloud ? .paletteGreen : isProject ? .paletteBlue : .paletteGray
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack {
                // Das Papier: die Farbe des Ordners, ganz hell auf Weiß
                RoundedRectangle(cornerRadius: 6).fill(.white)
                RoundedRectangle(cornerRadius: 6).fill(ink.opacity(isProject || isIcloud ? 0.16 : 0.28))
                Image(systemName: isTemp ? "clock.arrow.circlepath" : isIcloud ? "icloud.fill" : "folder.fill")
                    .font(.system(size: 54))
                    .foregroundStyle(ink)
                if isProject {
                    // Das Zeichen des Projekts: ein Claude am Mac gehört dazu
                    Image(systemName: "sparkles")
                        .font(.system(size: 20, weight: .semibold))
                        .foregroundStyle(.white)
                        .offset(y: 4)
                }
                if shareText != nil {
                    // Geteilt: zwei Personen oben rechts
                    Image(systemName: "person.2.fill")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(ink)
                        .padding(6)
                        .background(.white, in: Circle())
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
                        .padding(6)
                }
                if let onStar {
                    // Der Stern oben links (der Kreis sitzt wie der fürs Teilen 6 pt vom Rand; der Treffer ist größer)
                    FavoriteStar(isOn: isFavorite, badge: true, action: onStar)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                        .padding(-2)
                }
            }
            .aspectRatio(210 / 297, contentMode: .fit)
            .shadow(color: .black.opacity(0.08), radius: 3, y: 1)

            Text(name).font(.subheadline.weight(.medium)).lineLimit(1)
            Text((isIcloud ? "iCloud project · " : isProject ? "Project · " : "")
                 + (count == 1 ? "1 document" : "\(count) documents")
                 + (isTemp ? " · kept 2 weeks" : ""))
                .font(.caption).foregroundStyle(isProject || isIcloud ? ink : .secondary).lineLimit(1)
            if let shareText {
                Text(shareText).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .contentShape(Rectangle())
    }
}

struct DocCard: View {
    let doc: NoteDocument
    @EnvironmentObject private var store: DocumentStore
    @State private var image: UIImage?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack {
                Color.white
                if let image {
                    Image(uiImage: image).resizable().scaledToFit()
                }
            }
            .aspectRatio(210 / 297, contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: 4))
            .shadow(color: .black.opacity(0.12), radius: 3, y: 1)

            HStack(spacing: 6) {
                if doc.kind == .pdf {
                    Image(systemName: "doc.richtext").foregroundStyle(.secondary)
                }
                // Zu lang: Mitte kürzen, das Ende (Uhrzeit, Kapitel) unterscheidet oft
                Text(doc.title).font(.subheadline.weight(.medium)).lineLimit(1).truncationMode(.middle)
            }
            Text(doc.modified.formatted(date: .abbreviated, time: .shortened))
                .font(.caption).foregroundStyle(.secondary)
        }
        .contentShape(Rectangle())
        .task(id: "\(doc.modified.timeIntervalSince1970)-\(store.inkVersions[doc.id] ?? 0)") {
            image = store.thumbnail(for: doc, width: 300)
        }
    }
}

/// Fotos für ein neues LaTeX-Dokument, die nicht hinaufgingen (LibraryView, „Try Again“)
private struct UnsentPhotos {
    var folder: String
    var name: String
    var photos: [Data]
    var error: String
}
