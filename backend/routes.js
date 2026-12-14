/**
 * Composition root and route table: wires cross-feature lifecycle and read
 * hooks once at startup, then declares every action of the web app with its
 * access level and controller handler.
 */

ListsService.configure({ listForms: FormsService.listForms });
FormsPatch.configure({ onSlugChanging: ClientsService.keepClientForms });
FormsPublic.configure({ slotAvailability: ResponsesService.slotAvailability });
ResponsesNotify.configure({ linkedBookings: KeyBookingSeries.bookingsOf });
FormsService.configure({
  onDeleted: ClientsService.forgetForm,
  slotAvailability: ResponsesService.slotAvailability,
  formStats: ResponsesService.formStats,
});

var Routes = (function () {
  var [AC, CC, VC, FC, LC, KC, TC, KBC, ASC, PC, BMC, SC, MC, SVC, DC, PRC] = [
    AuthController,
    ClientsController,
    ViewerController,
    FormsController,
    ListsController,
    KeysController,
    TransfersController,
    KeyBookingController,
    AdminSubmissionsController,
    ProgressController,
    BookingMarksController,
    SubmissionsController,
    MatchingController,
    SheetViewsController,
    DownloadsController,
    PrintController,
  ];
  return Router.create(
    [
      { action: "admin.login", access: Access.ADMIN, handler: AC.login },
      { action: "admin.clients.list", access: Access.ADMIN, handler: CC.list },
      { action: "admin.clients.create", access: Access.ADMIN, handler: CC.create },
      { action: "admin.clients.update", access: Access.ADMIN, handler: CC.update },
      { action: "admin.clients.regenerate", access: Access.ADMIN, handler: CC.regenerate },
      { action: "admin.clients.key", access: Access.ADMIN, handler: CC.setKey },
      { action: "admin.clients.showKey", access: Access.ADMIN, handler: CC.showKey },
      { action: "admin.clients.remove", access: Access.ADMIN, handler: CC.remove },
      { action: "viewer.me", access: Access.CLIENT, handler: VC.me },
      { action: "viewer.open", access: Access.CLIENT, handler: VC.open },
      { action: "viewer.data", access: Access.CLIENT, handler: VC.data },
      { action: "viewer.review", access: Access.CLIENT, handler: VC.review },
      { action: "viewer.progress.mark", access: Access.CLIENT, handler: VC.markProgress },
      { action: "viewer.marks.save", access: Access.CLIENT, handler: VC.saveMarks },
      { action: "viewer.marks.config", access: Access.CLIENT, handler: VC.configMarks },
      { action: "viewer.team.acceptSize", access: Access.CLIENT, handler: VC.acceptSize },
      { action: "getForm", access: Access.PUBLIC, handler: FC.getForm },
      { action: "admin.forms.list", access: Access.ADMIN, handler: FC.list },
      { action: "admin.forms.get", access: Access.ADMIN, handler: FC.get },
      { action: "admin.forms.create", access: Access.ADMIN, handler: FC.create },
      { action: "admin.forms.update", access: Access.ADMIN, handler: FC.update },
      { action: "admin.forms.duplicate", access: Access.ADMIN, handler: FC.duplicate },
      { action: "admin.forms.delete", access: Access.ADMIN, handler: FC.remove },
      { action: "admin.lists.get", access: Access.ADMIN, handler: LC.get },
      { action: "admin.lists.set", access: Access.ADMIN, handler: LC.set },
      { action: "admin.lists.create", access: Access.ADMIN, handler: LC.create },
      { action: "admin.lists.rename", access: Access.ADMIN, handler: LC.rename },
      { action: "admin.lists.delete", access: Access.ADMIN, handler: LC.remove },
      { action: "admin.keys.list", access: Access.ADMIN, handler: KC.list },
      { action: "admin.keys.extend", access: Access.ADMIN, handler: KC.extend },
      { action: "transfer.decide", access: Access.KEY, handler: TC.transferDecide },
      { action: "transfer.cancel", access: Access.KEY, handler: TC.cancel },
      { action: "admin.transfer.decide", access: Access.ADMIN, handler: TC.adminTransferDecide },
      { action: "bookingTeam", access: Access.KEY, handler: KBC.bookingTeam },
      { action: "admin.bookings.next", access: Access.ADMIN, handler: KBC.next },
      { action: "admin.bookings.bookForTeam", access: Access.ADMIN, handler: KBC.bookForTeam },
      { action: "admin.submissions", access: Access.ADMIN, handler: ASC.submissions },
      { action: "admin.submission.update", access: Access.ADMIN, handler: ASC.update },
      { action: "admin.submission.delete", access: Access.ADMIN, handler: ASC.remove },
      { action: "admin.submission.resetKey", access: Access.ADMIN, handler: ASC.resetKey },
      { action: "admin.submission.key", access: Access.ADMIN, handler: ASC.submissionKey },
      { action: "admin.submission.acceptSize", access: Access.ADMIN, handler: ASC.acceptSize },
      { action: "admin.progress.mark", access: Access.ADMIN, handler: PC.adminMark },
      { action: "admin.marks.save", access: Access.ADMIN, handler: BMC.adminSave },
      { action: "submit", access: Access.PUBLIC, handler: SC.submit },
      { action: "lookup", access: Access.KEY, handler: SC.lookup },
      { action: "progress.mine", access: Access.KEY, handler: PC.mine },
      { action: "update", access: Access.KEY, handler: SC.update },
      { action: "remove", access: Access.KEY, handler: SC.remove },
      { action: "admin.matching.import", access: Access.ADMIN, handler: MC.importNumbers },
      { action: "admin.matching.list", access: Access.ADMIN, handler: MC.list },
      { action: "admin.matching.decide", access: Access.ADMIN, handler: MC.decide },
      { action: "admin.matching.remove", access: Access.ADMIN, handler: MC.remove },
      { action: "admin.views.rebuild", access: Access.ADMIN, handler: SVC.rebuild },
      { action: "admin.download.start", access: Access.ADMIN, handler: DC.start },
      { action: "admin.download.team", access: Access.ADMIN, handler: DC.downloadTeam },
      { action: "admin.download.finish", access: Access.ADMIN, handler: DC.finish },
      { action: "admin.download.pack", access: Access.ADMIN, handler: DC.pack },
      { action: "admin.download.chunk", access: Access.ADMIN, handler: DC.chunk },
      { action: "admin.print.reservations", access: Access.ADMIN, handler: PRC.reservations },
      { action: "admin.print.teamList", access: Access.ADMIN, handler: PRC.teamList },
      { action: "admin.print.marks", access: Access.ADMIN, handler: PRC.marks },
    ],
    {
      requireAdmin: AuthService.requireAdmin,
      requireClient: ClientsAccess.requireClient,
    },
  );
})();
