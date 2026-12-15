const app = Vue.component("app", {
  data: () => ({
    jobs: [],
    overview: [],
    refresh: 60,
    showDetail: false,
    pagenumber: 1,
    totalPages: 0,
    showConfirm: false,
    showConfirmMulti: false,
    showConfirmRequeue: false,
    showConfirmRequeueMulti: false,
    showNewJob: false,
    jobData: {},
    deletec: false,
    requeuec: false,
    pagesize: 50,
    sendClean: false,
    createc: false,
    property: "",
    search: "",
    object: "",
    property2: "",
    search2: "",
    object2: "",
    property3: "",
    search3: "",
    object3: "",
    autoRefresh: false,
    autoRefreshTimer: null,
    newLimit: null,
    skip: 0,
    name: "",
    state: "",
    nameprop: "",
    loading: false,
    hideSlide: true,
    collection: "",
    liveCollection: "",
    collections: [],
    readOnly: false,
  }),
  methods: {
    loadCollections() {
      return axios
        .get("api/collections")
        .then((result) => result.data)
        .then((data) => {
          this.liveCollection = data.live;
          this.collections = data.collections;
        })
        .catch(console.log);
    },
    changeCollection(name) {
      this.collection = name === this.liveCollection ? "" : name;
      // Mutations send this header; the server rejects it for non-live collections.
      axios.defaults.headers.common["X-Agendash-Collection"] = this.collection;
      this.pagenumber = 1;
      this.skip = 0;
      this.refreshData();
    },
    openNav() {
      document.getElementById("mySidebar").style.width = "100%";
      document.getElementById("main").style.marginLeft = "100%";
      this.hideSlide = false;
    },
    closeNav() {
      document.getElementById("mySidebar").style.width = "0";
      document.getElementById("main").style.marginLeft = "0";
      this.hideSlide = true;
    },
    showJobDetail(data) {
      this.jobData = data;
      this.showDetail = true;
    },
    readyClean() {
      this.sendClean = true;
    },
    confirmDelete(data) {
      this.jobData = data;
      this.showConfirm = true;
    },
    confirmDeleteMulti(data) {
      this.jobData = data;
      this.showConfirmMulti = true;
    },
    confirmRequeue(data) {
      this.jobData = data;
      this.showConfirmRequeue = true;
    },
    confirmRequeueMulti(data) {
      this.jobData = data;
      this.showConfirmRequeueMulti = true;
    },
    newJob(data) {
      this.jobData = data;
      this.showNewJob = true;
    },
    searchForm(name, search, property, limit, skip, refresh, state, object, search2, property2, object2, search3, property3, object3, autoRefresh) {
      this.pagesize = limit ? limit : this.pagesize
        this.name = name
        this.search = search
        this.property = property
        this.skip = skip
        this.refresh = refresh
        this.state = state
        this.object = object ? object : this.object
        this.search2 = search2
        this.property2 = property2
        this.object2 = object2 ? object2 : this.object2
        this.search3 = search3
        this.property3 = property3
        this.object3 = object3 ? object3 : this.object3
        this.autoRefresh = !!autoRefresh

        // Form changed, reset the pagination state
        this.pagenumber = 1
        this.totalPages = 1

        this.fetchData(
          this.name,
          this.search,
          this.property,
          this.pagesize,
          this.skip,
          this.refresh,
          this.state,
          this.object,
          this.search2,
          this.property2,
          this.object2,
          this.search3,
          this.property3,
          this.object3
        );

        this.scheduleAutoRefresh();
    },
    scheduleAutoRefresh() {
      if (this.autoRefreshTimer) {
        clearTimeout(this.autoRefreshTimer);
        this.autoRefreshTimer = null;
      }
      if (!this.autoRefresh) {
        return;
      }
      const intervalMs = (parseFloat(this.refresh) || 60) * 1000;
      this.autoRefreshTimer = setTimeout(() => {
        this.refreshData();
        this.scheduleAutoRefresh();
      }, intervalMs);
    },
    refreshData() {
      this.fetchData(
        this.name,
        this.search,
        this.property,
        this.pagesize,
        this.skip,
        this.refresh,
        this.state,
        this.object,
        this.search2,
        this.property2,
        this.object2,
        this.search3,
        this.property3,
        this.object3
      );
    },
    pagechange(action) {
      if (action === "next") {
        this.pagenumber++;
      }
      if (action === "prev") {
        this.pagenumber--;
      }
      this.skip = (this.pagenumber - 1) * this.pagesize;
      this.fetchData(
        this.name,
        this.search,
        this.property,
        this.pagesize,
        this.skip,
        this.refresh,
        this.state,
        this.object,
        this.search2,
        this.property2,
        this.object2,
        this.search3,
        this.property3,
        this.object3
      );
    },
    fetchData(
      name = "",
      search = "",
      property = "",
      limit = 50,
      skip = 0,
      refresh = 60,
      state = "",
      object,
      search2 = "",
      property2 = "",
      object2,
      search3 = "",
      property3 = "",
      object3
    ) {
      this.loading = true;
      // Ignore responses from requests superseded by a newer one (e.g. a quick collection switch).
      this._fetchSeq = (this._fetchSeq || 0) + 1;
      const seq = this._fetchSeq;
      this.pagesize = this.pagesize === 0 ? parseInt(limit) : this.pagesize;
      this.refresh = parseFloat(refresh);
      const url = `api?limit=${limit}&job=${name}&skip=${skip}&property=${property}${
        object ? "&isObjectId=true" : ""
      }${state ? `&state=${state}` : ""}&q=${search}&property2=${property2}${
        object2 ? "&isObjectId2=true" : ""
      }&q2=${search2}&property3=${property3}${
        object3 ? "&isObjectId3=true" : ""
      }&q3=${search3}${
        this.collection ? `&collection=${encodeURIComponent(this.collection)}` : ""
      }`;
      return axios
        .get(url)
        .then((result) => result.data)
        .then(
          (data) => {
            if (seq !== this._fetchSeq) return;
            this.jobs = data.jobs;
            this.search = search;
            this.property = property;
            this.object = object;
            this.search2 = search2;
            this.property2 = property2;
            this.object2 = object2;
            this.search3 = search3;
            this.property3 = property3;
            this.object3 = object3;
            this.overview = data.overview;
            this.loading = false;
            this.totalPages = data.totalPages;
            this.readOnly = !!data.readOnly;
          },
          () => {
            if (seq !== this._fetchSeq) return;
            this.loading = false;
            this.jobs = [];
          }
        )
        .catch(console.log);
    },

    popupmessage(data) {
      if (data === "delete") {
        this.deletec = true;
        setTimeout(() => {
          this.deletec = false;
        }, 2000);
      }
      if (data === "multidelete") {
        this.deletec = true;
        setTimeout(() => {
          this.deletec = false;
        }, 2000);
      }
      if (data === "requeue") {
        this.requeuec = true;
        setTimeout(() => {
          this.requeuec = false;
        }, 2000);
      }
      if (data === "multirequeue") {
        this.requeuec = true;
        setTimeout(() => {
          this.requeuec = false;
        }, 2000);
      }
      if (data === "create") {
        this.createc = true;
        setTimeout(() => {
          this.createc = false;
        }, 2000);
      }
    },
  },
  created() {
    this.loadCollections();
    return this.fetchData();
  },
  beforeDestroy() {
    if (this.autoRefreshTimer) {
      clearTimeout(this.autoRefreshTimer);
      this.autoRefreshTimer = null;
    }
  },
  render: function () {with(this){return _c('div',{staticClass:"container-fluid",class:{'archive-view':readOnly}},[_c('div',{},[_c('div',{staticClass:"navbar navbar-dark fixed-top bg-dark flex-md-nowrap p-0 shadow"},[_c('div',{staticClass:"d-flex"},[_m(0),_c('div',{staticClass:"d-md-none w-50"},[_c('div',{staticClass:"sidebar-collapse",attrs:{"id":"mySidebar"},on:{"click":function($event){return closeNav()}}},[_c('a',{staticClass:"closebtn",attrs:{"href":"javascript:void(0)"},on:{"click":function($event){return closeNav()}}},[_v("×")]),(hideSlide === false)?_c('div',{staticClass:"bg-light overflow-auto"},[_c('sidebar',{attrs:{"overview":overview,"pagesize":pagesize,"loading":loading},on:{"search-sidebar":searchForm,"new-job":newJob}})],1):_e()]),_c('div',{staticClass:"slidebar-container-button",attrs:{"id":"main"}},[_c('button',{staticClass:"openbtn",on:{"click":function($event){return openNav()}}},[_v("☰")])])])])])]),_c('div',{staticClass:"row pt-5"},[(hideSlide === true)?_c('div',{staticClass:"col-md-2 d-none d-md-block bg-light overflow-auto"},[_c('sidebar',{attrs:{"overview":overview,"pagesize":pagesize,"loading":loading},on:{"search-sidebar":searchForm,"new-job":newJob}})],1):_e(),_c('main',{staticClass:"col-md-10 ml-sm-auto col-lg-10 px-4 pt-3 pb-5",attrs:{"role":"main"}},[(readOnly)?_c('div',{staticClass:"col-12"},[_c('div',{staticClass:"alert alert-warning mt-2 mb-0"},[_v("Viewing archive collection "+_s(collection)+" (requeue creates new jobs in "+_s(liveCollection)+")")])]):_e(),_c('div',{staticClass:"col-12"},[_c('topbar',{attrs:{"collection":collection||liveCollection,"collections":collections,"name":name,"state":state,"search":search,"property":property,"search2":search2,"property2":property2,"search3":search3,"property3":property3},on:{"search-form":searchForm,"collection-change":changeCollection}})],1),_c('div',{staticClass:"col-12"},[_c('job-list',{attrs:{"pagesize":pagesize,"pagenumber":pagenumber,"totalPages":totalPages,"skip":skip,"jobs":jobs,"sendClean":sendClean,"loading":loading},on:{"confirm-delete":confirmDelete,"confirm-multi-delete":confirmDeleteMulti,"confirm-requeue":confirmRequeue,"confirm-multi-requeue":confirmRequeueMulti,"show-job-detail":showJobDetail,"pagechange":pagechange}})],1)])]),_m(1),(showDetail)?_c('job-detail',{attrs:{"job":jobData}}):_e(),(showConfirm)?_c('confirm-delete',{attrs:{"job":jobData},on:{"popup-message":function($event){return popupmessage('delete')},"refresh-data":refreshData}}):_e(),(showConfirmMulti)?_c('confirm-multi-delete',{attrs:{"jobs":jobData},on:{"ready-clean":readyClean,"popup-message":function($event){return popupmessage('multidelete')},"refresh-data":refreshData}}):_e(),(showConfirmRequeue)?_c('confirm-requeue',{attrs:{"job":jobData},on:{"popup-message":function($event){return popupmessage('requeue')},"refresh-data":refreshData}}):_e(),(showConfirmRequeueMulti)?_c('confirm-multi-requeue',{attrs:{"jobs":jobData},on:{"ready-clean":readyClean,"popup-message":function($event){return popupmessage('multirequeue')},"refresh-data":refreshData}}):_e(),_c('popup-message',{attrs:{"deletec":deletec,"requeuec":requeuec,"createc":createc}}),(showNewJob)?_c('new-job',{on:{"popup-message":function($event){return popupmessage('create')},"refresh-data":fetchData}}):_e()],1)}},
  staticRenderFns: [
    function () {with(this){return _c('div',[_c('a',{staticClass:"navbar-brand col-sm-10 col-md-10 mr-0 tittle"},[_v(" Agendash")])])}},
    function () {with(this){return _c('div',{staticClass:"row bg-dark py-3"},[_c('div',{staticClass:"col-6 m-auto text-light text-center"},[_c('small',[_v("UI written by "),_c('a',{staticClass:"text-light",attrs:{"href":"https://www.softwareontheroad.com/about","target":"_BLANK"}},[_v("Sam Quinn")]),_v(". Backend by Agenda team.")])])])}},
  ],
});
